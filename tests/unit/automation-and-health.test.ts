import { describe, expect, it } from "vitest";
import { computeNextRunAt, isValidCronExpression } from "@/lib/automation-engine";
import { AUTOMATION_PRESETS } from "@/lib/automation-presets";
import {
  decryptWebhookSecret,
  encryptWebhookSecret,
  signAutomationWebhookPayload,
} from "@/lib/webhook-keys";
import { checkCompanyDnsHealth } from "@/lib/mail-health";

describe("Automation schedule, presets, webhook crypto & DNS checks", () => {
  it("validates cron expressions and calculates future nextRunAt", () => {
    expect(isValidCronExpression("0 9 * * 1")).toBe(true);
    expect(isValidCronExpression("invalid-cron")).toBe(false);

    const next = computeNextRunAt("0 9 * * *", "UTC");
    expect(next).toBeInstanceOf(Date);
    expect(next!.getTime()).toBeGreaterThan(Date.now());
  });

  it("includes ready-made presets for staff, manager, and HR", () => {
    const keys = new Set(AUTOMATION_PRESETS.map((p) => p.key));
    expect(keys.has("STAFF_FOLLOW_UP")).toBe(true);
    expect(keys.has("STAFF_INVOICE_REMINDER")).toBe(true);
    expect(keys.has("MANAGER_WEEKLY_TEAM_REPORT")).toBe(true);
    expect(keys.has("HR_ONBOARDING_SERIES")).toBe(true);
    expect(keys.has("HR_BIRTHDAY_WISHES")).toBe(true);
    expect(keys.has("HR_WORK_ANNIVERSARY_WISHES")).toBe(true);
    expect(keys.has("HR_FESTIVAL_ANNOUNCEMENT")).toBe(true);
    expect(keys.has("HR_PROBATION_REMINDER")).toBe(true);
    expect(keys.has("HR_CONTRACT_REMINDER")).toBe(true);
  });

  it("encrypts/decrypts webhook secrets and signs payloads deterministically", () => {
    const secret = "whsec_demo_secret_123456";
    const encrypted = encryptWebhookSecret(secret);
    expect(encrypted).not.toContain(secret);
    expect(decryptWebhookSecret(encrypted)).toBe(secret);

    const signed = signAutomationWebhookPayload({
      rawBody: '{"ok":true}',
      signingSecret: secret,
      timestamp: "1700000000",
    });
    expect(signed.signature).toMatch(/^t=1700000000,v1=[a-f0-9]{64}$/);
  });

  it("runs real DNS SPF/DKIM/DMARC checks and produces fix instructions on missing records", async () => {
    const missing = await checkCompanyDnsHealth("nonexistent-domain-check.invalid", "resend");
    expect(missing.spf.status).toBe("FAIL");
    expect(missing.dkim.status).toBe("FAIL");
    expect(missing.dmarc.status).toBe("FAIL");
    expect(missing.spf.fixSuggestion).toContain("v=spf1");
    expect(missing.dkim.fixSuggestion).toContain("resend._domainkey");
    expect(missing.dmarc.fixSuggestion).toContain("v=DMARC1");
  });
});
