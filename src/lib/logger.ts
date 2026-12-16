const SENSITIVE_KEYS = new Set([
  "password",
  "passwordHash",
  "token",
  "secret",
  "apiKey",
  "encryptedSecret",
  "totpSecret",
  "authorization",
  "cookie",
]);

function scrub(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[truncated]";
  if (value === null || value === undefined) return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      ...(process.env.NODE_ENV !== "production" && value.stack ? { stack: value.stack } : {}),
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => scrub(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(k) || /secret|password|token|apikey/i.test(k)) {
        out[k] = "[redacted]";
      } else {
        out[k] = scrub(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export function logInfo(event: string, context?: Record<string, unknown>) {
  const entry = {
    level: "info",
    timestamp: new Date().toISOString(),
    event,
    ...(context ? { context: scrub(context) } : {}),
  };
  console.info(JSON.stringify(entry));
}

export function logWarn(event: string, context?: Record<string, unknown>) {
  const entry = {
    level: "warn",
    timestamp: new Date().toISOString(),
    event,
    ...(context ? { context: scrub(context) } : {}),
  };
  console.warn(JSON.stringify(entry));
}

export function logError(event: string, error?: unknown, context?: Record<string, unknown>) {
  const entry = {
    level: "error",
    timestamp: new Date().toISOString(),
    event,
    ...(error !== undefined ? { error: scrub(error) } : {}),
    ...(context ? { context: scrub(context) } : {}),
  };
  console.error(JSON.stringify(entry));
}
