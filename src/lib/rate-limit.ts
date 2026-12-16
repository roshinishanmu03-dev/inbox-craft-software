import { NextResponse } from "next/server";

interface BucketEntry {
  timestamps: number[];
}

const buckets = new Map<string, BucketEntry>();
const MAX_BUCKETS = 5000;

export interface RateLimitResult {
  ok: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

export function getClientIpFromRequest(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const first = fwd.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  return realIp || "127.0.0.1";
}

export function consumeRateLimit(options: {
  key: string;
  limit: number;
  windowMs: number;
  nowMs?: number;
}): RateLimitResult {
  const now = options.nowMs ?? Date.now();
  const windowStart = now - options.windowMs;

  if (buckets.size > MAX_BUCKETS) {
    for (const [k, v] of buckets.entries()) {
      const recent = v.timestamps.filter((t) => t > windowStart);
      if (recent.length === 0) {
        buckets.delete(k);
      } else {
        v.timestamps = recent;
      }
    }
  }

  const entry = buckets.get(options.key) ?? { timestamps: [] };
  entry.timestamps = entry.timestamps.filter((t) => t > windowStart);

  if (entry.timestamps.length >= options.limit) {
    const oldest = entry.timestamps[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
    buckets.set(options.key, entry);
    return {
      ok: false,
      limit: options.limit,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  entry.timestamps.push(now);
  buckets.set(options.key, entry);

  return {
    ok: true,
    limit: options.limit,
    remaining: Math.max(0, options.limit - entry.timestamps.length),
    retryAfterSeconds: 0,
  };
}

export function resetRateLimitBuckets(): void {
  buckets.clear();
}

export function buildRateLimitResponse(result: RateLimitResult, message?: string): NextResponse {
  return NextResponse.json(
    {
      error:
        message ||
        `Too many requests. Please wait ${result.retryAfterSeconds} second(s) before trying again.`,
    },
    {
      status: 429,
      headers: {
        "Retry-After": String(result.retryAfterSeconds),
        "X-RateLimit-Limit": String(result.limit),
        "X-RateLimit-Remaining": String(result.remaining),
      },
    },
  );
}
