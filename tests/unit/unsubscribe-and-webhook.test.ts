import { describe, expect, it } from "vitest";
import {
  appendExternalUnsubscribeFooter,
  createUnsubscribeToken,
  verifyUnsubscribeToken,
} from "@/lib/unsubscribe";
import { signResendWebhookPayload, verifyResendWebhookSignature } from "@/lib/webhook";

describe("Unsubscribe tokens & external footer", () => {
  it("creates, verifies, and rejects tampered unsubscribe tokens", () => {
    const token = createUnsubscribeToken("comp_123", "User@Example.COM");
    const verified = verifyUnsubscribeToken(token);
    expect(verified).toEqual({
      companyId: "comp_123",
      email: "user@example.com",
    });

    expect(verifyUnsubscribeToken(`${token}tampered`)).toBeNull();
    expect(verifyUnsubscribeToken("invalid")).toBeNull();
  });

  it("appends footer and unsubscribe link to external email text and html", () => {
    const out = appendExternalUnsubscribeFooter({
      body: "Hello customer,\n\nYour update is attached.",
      companyName: "QuantumQ",
      footerAddress: "123 Innovation Way",
      companyId: "comp_1",
      email: "customer@acme.test",
    });

    expect(out.text).toContain("QuantumQ · 123 Innovation Way");
    expect(out.text).toContain("/unsubscribe?token=");
    expect(out.html).toContain("Unsubscribe from future external emails");
    expect(out.html).toContain(out.unsubscribeUrl);
  });
});

describe("Resend Svix webhook signature verification", () => {
  const secret = "whsec_dGVzdC1pbmJveC1jcmFmdC13ZWJob29rLXNlY3JldC0yMDI2";

  it("accepts valid signatures and rejects invalid/stale ones", () => {
    const svixId = "msg_abc123";
    const ts = String(Math.floor(Date.now() / 1000));
    const rawBody = JSON.stringify({ type: "email.delivered", data: { email_id: "re_1" } });

    const sig = signResendWebhookPayload({
      svixId,
      svixTimestamp: ts,
      rawBody,
      secret,
    });

    expect(
      verifyResendWebhookSignature({
        rawBody,
        svixId,
        svixTimestamp: ts,
        svixSignature: sig,
        secret,
      }),
    ).toBe(true);

    // Tampered body
    expect(
      verifyResendWebhookSignature({
        rawBody: rawBody + " ",
        svixId,
        svixTimestamp: ts,
        svixSignature: sig,
        secret,
      }),
    ).toBe(false);

    // Stale timestamp (> 5 min)
    const oldTs = String(Math.floor(Date.now() / 1000) - 600);
    const oldSig = signResendWebhookPayload({
      svixId,
      svixTimestamp: oldTs,
      rawBody,
      secret,
    });
    expect(
      verifyResendWebhookSignature({
        rawBody,
        svixId,
        svixTimestamp: oldTs,
        svixSignature: oldSig,
        secret,
      }),
    ).toBe(false);

    // Missing secret
    expect(
      verifyResendWebhookSignature({
        rawBody,
        svixId,
        svixTimestamp: ts,
        svixSignature: sig,
        secret: "",
      }),
    ).toBe(false);
  });
});
