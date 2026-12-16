import { describe, expect, it } from "vitest";
import * as OTPAuth from "otpauth";
import {
  generateNumericOtp,
  generateOneTimePassword,
  generateRecoveryCodes,
  hashSecret,
  signPayload,
  verifySecret,
  verifySignedPayload,
} from "@/lib/crypto";
import { createTotpEnrollment, verifyTotpCode } from "@/lib/totp";
import {
  DEFAULT_HR_MAIL_TYPES,
  DEFAULT_MAIL_TYPE_RULES,
  DEFAULT_MANAGER_MAIL_TYPES,
} from "@/lib/mail-rules";

describe("crypto & TOTP helpers", () => {
  it("hashes and verifies passwords with argon2id", async () => {
    const hash = await hashSecret("SuperSecret!2026");
    expect(hash).toContain("$argon2id$");
    expect(await verifySecret(hash, "SuperSecret!2026")).toBe(true);
    expect(await verifySecret(hash, "WrongPassword")).toBe(false);
  });

  it("signs and verifies payloads and rejects tampering", () => {
    const token = signPayload({ userId: "u1", step: "EMAIL_OTP" }, 60);
    const verified = verifySignedPayload<{ userId: string; step: string }>(token);
    expect(verified?.userId).toBe("u1");
    expect(verified?.step).toBe("EMAIL_OTP");

    const tampered = token.slice(0, -3) + "xxx";
    expect(verifySignedPayload(tampered)).toBeNull();
  });

  it("generates 6-digit numeric OTPs, strong temp passwords, and recovery codes", () => {
    const otp = generateNumericOtp(6);
    expect(otp).toMatch(/^\d{6}$/);

    const pw = generateOneTimePassword(14);
    expect(pw.length).toBeGreaterThanOrEqual(14);

    const codes = generateRecoveryCodes(8);
    expect(codes).toHaveLength(8);
    for (const c of codes) {
      expect(c).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}$/);
    }
  });

  it("enrolls and validates TOTP codes", async () => {
    const enrollment = await createTotpEnrollment("roshini@inboxcraft.io");
    expect(enrollment.secretBase32.length).toBeGreaterThan(10);
    expect(enrollment.qrDataUrl).toMatch(/^data:image\/png;base64,/);

    const totp = new OTPAuth.TOTP({
      issuer: "Inbox Craft",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(enrollment.secretBase32),
    });
    const currentCode = totp.generate();
    expect(verifyTotpCode(enrollment.secretBase32, currentCode)).toBe(true);
    expect(verifyTotpCode(enrollment.secretBase32, "000000")).toBe(false);
  });

  it("defines all default HR-level and MANAGER-level MailTypeRules", () => {
    expect(DEFAULT_HR_MAIL_TYPES).toEqual([
      "offer letter",
      "interview result",
      "rejection letter",
      "policy change",
      "salary or bonus",
      "exit mail",
      "legal or compliance",
      "company-wide announcement to external parties",
    ]);
    expect(DEFAULT_MANAGER_MAIL_TYPES).toEqual([
      "follow-up",
      "quotation",
      "meeting request",
      "support reply",
      "invoice reminder",
      "vendor order",
      "team report",
    ]);
    expect(DEFAULT_MAIL_TYPE_RULES).toHaveLength(15);
  });
});
