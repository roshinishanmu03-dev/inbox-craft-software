const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

const CSRF_EXEMPT_PREFIXES = ["/api/webhooks/", "/api/public/"];

export function isCsrfExemptPath(pathname: string): boolean {
  return CSRF_EXEMPT_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

export function getExpectedOrigins(reqOrigin: string, hostHeader?: string | null): Set<string> {
  const allowed = new Set<string>();
  try {
    allowed.add(new URL(reqOrigin).origin);
  } catch {
    // ignore malformed URL
  }
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl) {
    try {
      allowed.add(new URL(appUrl).origin);
    } catch {
      // ignore malformed APP_URL
    }
  }
  if (hostHeader) {
    allowed.add(`https://${hostHeader.trim()}`);
    allowed.add(`http://${hostHeader.trim()}`);
  }
  return allowed;
}

export function verifyCsrfHeaders(input: {
  method: string;
  pathname: string;
  requestOrigin: string;
  hostHeader?: string | null;
  originHeader?: string | null;
  refererHeader?: string | null;
  secFetchSiteHeader?: string | null;
}): { ok: true } | { ok: false; reason: string } {
  const method = input.method.toUpperCase();
  if (!STATE_CHANGING_METHODS.has(method)) {
    return { ok: true };
  }
  if (!input.pathname.startsWith("/api/")) {
    return { ok: true };
  }
  if (isCsrfExemptPath(input.pathname)) {
    return { ok: true };
  }

  const fetchSite = input.secFetchSiteHeader?.trim().toLowerCase();
  if (fetchSite === "cross-site") {
    return { ok: false, reason: "Cross-site state-changing request rejected." };
  }

  const allowedOrigins = getExpectedOrigins(input.requestOrigin, input.hostHeader);

  if (input.originHeader) {
    try {
      const origin = new URL(input.originHeader).origin;
      if (!allowedOrigins.has(origin)) {
        return { ok: false, reason: "Origin mismatch detected." };
      }
      return { ok: true };
    } catch {
      return { ok: false, reason: "Invalid Origin header." };
    }
  }

  if (input.refererHeader) {
    try {
      const refOrigin = new URL(input.refererHeader).origin;
      if (!allowedOrigins.has(refOrigin)) {
        return { ok: false, reason: "Referer mismatch detected." };
      }
      return { ok: true };
    } catch {
      return { ok: false, reason: "Invalid Referer header." };
    }
  }

  return { ok: true };
}
