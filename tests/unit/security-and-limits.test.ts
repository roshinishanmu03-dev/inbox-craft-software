import { describe, expect, it } from "vitest";
import { verifyCsrfHeaders } from "@/lib/csrf";
import { consumeRateLimit, resetRateLimitBuckets } from "@/lib/rate-limit";
import { PLAN_DEFAULTS } from "@/lib/company-limits";
import { CompanyPlan } from "@prisma/client";

describe("CSRF header verification", () => {
  it("allows safe GET methods regardless of headers", () => {
    const res = verifyCsrfHeaders({
      method: "GET",
      pathname: "/api/hr/analytics",
      requestOrigin: "https://app.inboxcraft.io",
      originHeader: "https://evil.example",
    });
    expect(res.ok).toBe(true);
  });

  it("allows webhook and public unsubscribe paths", () => {
    const webhookRes = verifyCsrfHeaders({
      method: "POST",
      pathname: "/api/webhooks/automations",
      requestOrigin: "https://app.inboxcraft.io",
      originHeader: "https://external-caller.example",
      secFetchSiteHeader: "cross-site",
    });
    const unsubRes = verifyCsrfHeaders({
      method: "POST",
      pathname: "/api/public/unsubscribe",
      requestOrigin: "https://app.inboxcraft.io",
      originHeader: "https://mail-client.example",
    });
    expect(webhookRes.ok).toBe(true);
    expect(unsubRes.ok).toBe(true);
  });

  it("blocks cross-origin and Sec-Fetch-Site=cross-site mutations on authenticated APIs", () => {
    const crossOrigin = verifyCsrfHeaders({
      method: "POST",
      pathname: "/api/staff/mails",
      requestOrigin: "https://app.inboxcraft.io",
      originHeader: "https://attacker.evil",
    });
    expect(crossOrigin.ok).toBe(false);

    const fetchSiteCross = verifyCsrfHeaders({
      method: "DELETE",
      pathname: "/api/automations/123",
      requestOrigin: "https://app.inboxcraft.io",
      secFetchSiteHeader: "cross-site",
    });
    expect(fetchSiteCross.ok).toBe(false);
  });

  it("allows matching same-origin POST requests", () => {
    const sameOrigin = verifyCsrfHeaders({
      method: "POST",
      pathname: "/api/staff/mails",
      requestOrigin: "http://localhost:3000",
      originHeader: "http://localhost:3000",
      secFetchSiteHeader: "same-origin",
    });
    expect(sameOrigin.ok).toBe(true);
  });
});

describe("Sliding-window rate limiter & plan defaults", () => {
  it("blocks requests exceeding the window limit and resets after window expiry", () => {
    resetRateLimitBuckets();
    const baseTime = 1_700_000_000_000;

    for (let i = 0; i < 3; i++) {
      const r = consumeRateLimit({
        key: "test:login:1.2.3.4",
        limit: 3,
        windowMs: 60_000,
        nowMs: baseTime + i * 100,
      });
      expect(r.ok).toBe(true);
    }

    const blocked = consumeRateLimit({
      key: "test:login:1.2.3.4",
      limit: 3,
      windowMs: 60_000,
      nowMs: baseTime + 500,
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(59);

    const recovered = consumeRateLimit({
      key: "test:login:1.2.3.4",
      limit: 3,
      windowMs: 60_000,
      nowMs: baseTime + 61_000,
    });
    expect(recovered.ok).toBe(true);
  });

  it("defines strictly ascending quotas across STARTER, GROWTH, and ENTERPRISE plans", () => {
    expect(PLAN_DEFAULTS[CompanyPlan.STARTER].maxUsers).toBeLessThan(
      PLAN_DEFAULTS[CompanyPlan.GROWTH].maxUsers,
    );
    expect(PLAN_DEFAULTS[CompanyPlan.GROWTH].maxUsers).toBeLessThan(
      PLAN_DEFAULTS[CompanyPlan.ENTERPRISE].maxUsers,
    );
    expect(PLAN_DEFAULTS[CompanyPlan.STARTER].monthlyEmailLimit).toBeLessThan(
      PLAN_DEFAULTS[CompanyPlan.ENTERPRISE].monthlyEmailLimit,
    );
  });
});
