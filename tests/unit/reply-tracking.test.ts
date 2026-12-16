import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildMailReplyToAddress,
  extractEmailAddress,
  parseMailIdFromReplyTo,
  parseSenderIdentity,
} from "@/lib/reply-to";
import { classifyMailReply, classifyReplyFallback } from "@/lib/ai-reply";
import { parseRecipientsCsv } from "@/lib/csv";

describe("Reply-To parsing and signature verification", () => {
  it("builds a signed per-mail reply-to address and verifies its mailId", () => {
    const mailId = "cm1234567890abcdef";
    const addr = buildMailReplyToAddress(mailId);
    expect(addr).toMatch(/^reply\+cm1234567890abcdef\.[a-f0-9]{12}@/);
    expect(parseMailIdFromReplyTo(addr)).toBe(mailId);
    expect(parseMailIdFromReplyTo(`Inbox Craft <${addr}>`)).toBe(mailId);

    // Tampered signature must be rejected
    const tampered = addr.replace(/\.[a-f0-9]{12}@/, ".000000000000@");
    expect(parseMailIdFromReplyTo(tampered)).toBeNull();
  });

  it("extracts sender name and email cleanly", () => {
    expect(extractEmailAddress("Buyer Name <Buyer@ACME.example>")).toBe("buyer@acme.example");
    expect(parseSenderIdentity('"Maya Patel" <maya@acme.io>')).toEqual({
      email: "maya@acme.io",
      name: "Maya Patel",
    });
  });
});

describe("Reply AI classifier and fallback", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.ANTHROPIC_API_KEY;
  });

  it("classifies accepted, rejected, needs follow-up, and angry replies via fallback", () => {
    const accepted = classifyReplyFallback({
      mailSubject: "Enterprise Proposal",
      mailBody: "Here are the terms.",
      mailType: "quotation",
      senderEmail: "buyer@acme.io",
      replySubject: "Re: Enterprise Proposal",
      replyBody: "Looks good! We agree and confirm we will move forward this week.",
    });
    expect(accepted.classification).toBe("ACCEPTED");
    expect(accepted.isAngry).toBe(false);

    const rejected = classifyReplyFallback({
      mailSubject: "Enterprise Proposal",
      mailBody: "Here are the terms.",
      mailType: "quotation",
      senderEmail: "buyer@acme.io",
      replySubject: "Re: Enterprise Proposal",
      replyBody: "Thanks, but we must decline and are not interested right now.",
    });
    expect(rejected.classification).toBe("REJECTED");
    expect(rejected.isAngry).toBe(false);

    const angry = classifyReplyFallback({
      mailSubject: "Enterprise Proposal",
      mailBody: "Here are the terms.",
      mailType: "quotation",
      senderEmail: "vip@acme.io",
      replySubject: "Re: Enterprise Proposal",
      replyBody: "This is completely unacceptable and ridiculous! Never contact us again!",
    });
    expect(angry.classification).toBe("REJECTED");
    expect(angry.isAngry).toBe(true);

    const followUp = classifyReplyFallback({
      mailSubject: "Enterprise Proposal",
      mailBody: "Here are the terms.",
      mailType: "quotation",
      senderEmail: "buyer@acme.io",
      replySubject: "Re: Enterprise Proposal",
      replyBody: "Could you share the quarterly pricing breakdown so our team can review?",
    });
    expect(followUp.classification).toBe("NEEDS_FOLLOW_UP");
    expect(followUp.isAngry).toBe(false);
  });

  it("uses Anthropic API when ANTHROPIC_API_KEY is configured and falls back on error", async () => {
    process.env.ANTHROPIC_API_KEY = "test-anthropic-key";
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          content: [
            {
              type: "text",
              text: JSON.stringify({
                classification: "NEEDS_FOLLOW_UP",
                reason: "Customer asked for a security review call next Tuesday.",
                isAngry: false,
              }),
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const aiRes = await classifyMailReply({
      mailSubject: "Proposal",
      mailBody: "Hello",
      mailType: "quotation",
      senderEmail: "buyer@acme.io",
      replySubject: "Re: Proposal",
      replyBody: "Can we schedule a security call next Tuesday?",
    });
    expect(aiRes.source).toBe("anthropic");
    expect(aiRes.classification).toBe("NEEDS_FOLLOW_UP");
    expect(aiRes.reason).toContain("security review");

    // Fallback when API returns 500
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("boom", { status: 500 }));
    const fallbackRes = await classifyMailReply({
      mailSubject: "Proposal",
      mailBody: "Hello",
      mailType: "quotation",
      senderEmail: "buyer@acme.io",
      replySubject: "Re: Proposal",
      replyBody: "Yes, we accept and let's proceed!",
    });
    expect(fallbackRes.source).toBe("keyword_fallback");
    expect(fallbackRes.classification).toBe("ACCEPTED");
  });

  it("parses optional important flag from CSV recipients", () => {
    const csv = [
      "email,name,company,important",
      "vip@acme.io,VIP Buyer,Acme,yes",
      "std@acme.io,Standard Buyer,Acme,no",
    ].join("\n");
    const res = parseRecipientsCsv(csv);
    expect(res.validCount).toBe(2);
    expect(res.recipients[0]?.isImportant).toBe(true);
    expect(res.recipients[1]?.isImportant).toBeUndefined();
  });
});
