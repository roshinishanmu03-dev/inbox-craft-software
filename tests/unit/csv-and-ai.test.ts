import { afterEach, describe, expect, it, vi } from "vitest";
import { parseRecipientsCsv } from "@/lib/csv";
import { generateLeaveRequestDraft, generateMailDraft } from "@/lib/ai-mail";

describe("CSV recipient parser", () => {
  it("parses 1,000+ recipients, removes duplicates, and reports invalid rows", () => {
    const lines = ["email,name,company"];
    for (let i = 1; i <= 1000; i++) {
      lines.push(`user${i}@example${(i % 5) + 1}.com,"User ${i}","Company ${i}"`);
    }
    // Add 10 duplicates (including uppercase variants)
    for (let i = 1; i <= 10; i++) {
      lines.push(`USER${i}@example${(i % 5) + 1}.com,Duplicate ${i},DupCo`);
    }
    // Add 3 invalid rows
    lines.push("not-an-email,Bad One,BadCo");
    lines.push(",Missing Email,NoEmailCo");
    lines.push("missing-domain@,Bad Two,BadCo");

    const parsed = parseRecipientsCsv(lines.join("\n"));
    expect(parsed.totalRows).toBe(1013);
    expect(parsed.validCount).toBe(1000);
    expect(parsed.duplicateCount).toBe(10);
    expect(parsed.invalidCount).toBe(3);
    expect(parsed.recipients).toHaveLength(1000);
    expect(parsed.recipients[0]).toEqual({
      email: "user1@example2.com",
      name: "User 1",
      company: "Company 1",
    });
  });

  it("supports reordered headers and quoted commas", () => {
    const csv = `company,name,email\n"Acme, Inc.","Maya Patel",MAYA@ACME.IO`;
    const parsed = parseRecipientsCsv(csv);
    expect(parsed.validCount).toBe(1);
    expect(parsed.recipients[0]).toEqual({
      email: "maya@acme.io",
      name: "Maya Patel",
      company: "Acme, Inc.",
    });
  });
});

describe("AI mail generator & fallback", () => {
  const originalKey = process.env.ANTHROPIC_API_KEY;

  afterEach(() => {
    process.env.ANTHROPIC_API_KEY = originalKey;
    vi.restoreAllMocks();
  });

  it("falls back to template text when ANTHROPIC_API_KEY is missing", async () => {
    process.env.ANTHROPIC_API_KEY = "";
    const out = await generateMailDraft({
      companyName: "QuantumQ",
      senderName: "Chithritha",
      scope: "EXTERNAL",
      type: "quotation",
      purpose: "Q4 Platform License",
      tone: "Professional",
      recipientCompany: "Acme Corp",
      contact: "Maya",
      keyPoints: "- 50 seats\n- Annual billing",
    });

    expect(out.source).toBe("template_fallback");
    expect(out.subject).toContain("Q4 Platform License");
    expect(out.body).toContain("Maya");
    expect(out.body).toContain("50 seats");
  });

  it("uses Anthropic API when key is configured and falls back if API errors", async () => {
    process.env.ANTHROPIC_API_KEY = "test-ant-key";
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          content: [
            {
              type: "text",
              text: JSON.stringify({
                subject: "AI Subject for Acme",
                body: "Hello Maya,\n\nAI crafted body.",
              }),
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const okRes = await generateMailDraft({
      companyName: "QuantumQ",
      senderName: "Chithritha",
      scope: "EXTERNAL",
      type: "follow-up",
      purpose: "Follow up",
      tone: "Warm",
      recipientCompany: "Acme",
      contact: "Maya",
    });
    expect(okRes.source).toBe("anthropic");
    expect(okRes.subject).toBe("AI Subject for Acme");

    // Simulate Anthropic API failure -> must fall back gracefully
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("Service Unavailable", { status: 503 }),
    );
    const fallbackRes = await generateLeaveRequestDraft({
      companyName: "QuantumQ",
      staffName: "Chithritha",
      startDate: "2026-12-20",
      endDate: "2026-12-22",
      reason: "Family vacation",
    });
    expect(fallbackRes.source).toBe("template_fallback");
    expect(fallbackRes.subject).toContain("Leave Request");
    expect(fallbackRes.body).toContain("Family vacation");
  });
});
