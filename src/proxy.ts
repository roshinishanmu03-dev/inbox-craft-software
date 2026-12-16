import { NextResponse, type NextRequest } from "next/server";
import { verifyCsrfHeaders } from "@/lib/csrf";

const SECURITY_HEADERS: Record<string, string> = {
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "X-DNS-Prefetch-Control": "off",
};

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname.startsWith("/api/")) {
    const csrf = verifyCsrfHeaders({
      method: request.method,
      pathname,
      requestOrigin: request.nextUrl.origin,
      hostHeader: request.headers.get("host"),
      originHeader: request.headers.get("origin"),
      refererHeader: request.headers.get("referer"),
      secFetchSiteHeader: request.headers.get("sec-fetch-site"),
    });

    if (!csrf.ok) {
      return NextResponse.json(
        { error: `Forbidden: CSRF check failed (${csrf.reason})` },
        { status: 403, headers: SECURITY_HEADERS },
      );
    }
  }

  const response = NextResponse.next();
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    response.headers.set(key, value);
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
