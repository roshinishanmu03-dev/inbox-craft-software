export type ReplyClassification = "ACCEPTED" | "REJECTED" | "NEEDS_FOLLOW_UP";

export interface ClassifyReplyInput {
  mailSubject: string;
  mailBody: string;
  mailType: string;
  recipientCompany?: string | null;
  senderEmail: string;
  senderName?: string | null;
  replySubject: string;
  replyBody: string;
}

export interface ClassifyReplyResult {
  classification: ReplyClassification;
  reason: string;
  isAngry: boolean;
  source: "anthropic" | "keyword_fallback";
}

const ANGRY_PATTERNS: RegExp[] = [
  /\bfurious\b/i,
  /\boutraged?\b/i,
  /\bunacceptable\b/i,
  /\bridiculous\b/i,
  /\bterrible\b/i,
  /\bworst\b/i,
  /\bscam\b/i,
  /\blawsuit\b/i,
  /\battorney\b/i,
  /\blegal action\b/i,
  /\breport you\b/i,
  /\bnever contact\b/i,
  /\bstop emailing\b/i,
  /\bwaste of time\b/i,
  /\bincompetent\b/i,
  /\bangry\b/i,
  /\bdisgusted\b/i,
  /\bharass/i,
];

const REJECT_PATTERNS: RegExp[] = [
  /\bnot interested\b/i,
  /\bno thank(s| you)\b/i,
  /\bwe (must |have decided to )?decline\b/i,
  /\bdeclin(e|ing)\b/i,
  /\breject(ed|ing)?\b/i,
  /\bwon['’]?t be moving forward\b/i,
  /\bnot moving forward\b/i,
  /\bcannot accept\b/i,
  /\bcan['’]?t accept\b/i,
  /\bdecided against\b/i,
  /\bgo(ing)? with another\b/i,
  /\bunsubscribe\b/i,
  /\bremove me\b/i,
  /\btake us off\b/i,
  /\bpass on this\b/i,
  /\bcancel\b/i,
];

const ACCEPT_PATTERNS: RegExp[] = [
  /\baccept(ed|ing)?\b/i,
  /\bwe agree\b/i,
  /\bagreed\b/i,
  /\bapproved?\b/i,
  /\bsigned\b/i,
  /\bconfirm(ed)?\b/i,
  /\bcount us in\b/i,
  /\blet['’]?s proceed\b/i,
  /\bhappy to proceed\b/i,
  /\bmove forward\b/i,
  /\bgo ahead\b/i,
  /\blooks good\b/i,
  /\bsounds good\b/i,
  /\byes,?\s*(please|let['’]?s)\b/i,
  /\bdeal\b/i,
];

export function classifyReplyFallback(input: ClassifyReplyInput): ClassifyReplyResult {
  const combined = `${input.replySubject}\n${input.replyBody}`.trim();

  const matchedAngry = ANGRY_PATTERNS.find((p) => p.test(combined));
  const exclamationHeavy = (combined.match(/!{2,}/g) ?? []).length > 0;
  const matchedReject = REJECT_PATTERNS.find((p) => p.test(combined));
  const matchedAccept = ACCEPT_PATTERNS.find((p) => p.test(combined));

  const isAngry = Boolean(matchedAngry) || (exclamationHeavy && Boolean(matchedReject));

  if (isAngry || (matchedReject && !matchedAccept)) {
    return {
      classification: "REJECTED",
      reason: isAngry
        ? "Reply shows strong dissatisfaction or anger and rejects the outreach."
        : "Reply explicitly declines or opts out of the proposal.",
      isAngry,
      source: "keyword_fallback",
    };
  }

  if (matchedAccept && !matchedReject) {
    return {
      classification: "ACCEPTED",
      reason: "Reply expresses explicit agreement or confirmation to move forward.",
      isAngry: false,
      source: "keyword_fallback",
    };
  }

  const hasQuestion = /\?/.test(combined);
  return {
    classification: "NEEDS_FOLLOW_UP",
    reason: hasQuestion
      ? "Reply asks questions or requests additional details that need follow-up."
      : "Reply requires clarification or a scheduled follow-up from the team.",
    isAngry: false,
    source: "keyword_fallback",
  };
}

export async function classifyMailReply(input: ClassifyReplyInput): Promise<ClassifyReplyResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) {
    return classifyReplyFallback(input);
  }

  const model = process.env.ANTHROPIC_MODEL?.trim() || "claude-3-5-sonnet-latest";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);

  const systemPrompt =
    'You classify B2B customer email replies for Inbox Craft. Respond ONLY with valid JSON containing keys: "classification" ("ACCEPTED" | "REJECTED" | "NEEDS_FOLLOW_UP"), "reason" (concise 1-2 sentence explanation), and "isAngry" (boolean, true if the tone is hostile, angry, or threatening).';

  const userPrompt = [
    `Original Mail Type: ${input.mailType}`,
    `Original Subject: ${input.mailSubject}`,
    `Original Body Snippet: ${input.mailBody.slice(0, 600)}`,
    input.recipientCompany ? `Customer Company: ${input.recipientCompany}` : null,
    `Reply From: ${input.senderName ? `${input.senderName} <${input.senderEmail}>` : input.senderEmail}`,
    `Reply Subject: ${input.replySubject}`,
    `Reply Body:\n${input.replyBody.slice(0, 2000)}`,
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: 300,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }],
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`Anthropic API returned ${res.status}`);
    }

    const payload = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    const rawText = payload.content?.find((c) => c.type === "text")?.text?.trim();
    if (!rawText) {
      throw new Error("Empty response from Anthropic API");
    }

    const cleaned = rawText
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();

    const parsed = JSON.parse(cleaned) as {
      classification?: unknown;
      reason?: unknown;
      isAngry?: unknown;
    };

    if (
      parsed.classification !== "ACCEPTED" &&
      parsed.classification !== "REJECTED" &&
      parsed.classification !== "NEEDS_FOLLOW_UP"
    ) {
      throw new Error("Invalid classification label from Anthropic API");
    }

    const reason =
      typeof parsed.reason === "string" && parsed.reason.trim().length > 0
        ? parsed.reason.trim()
        : "Classified by Anthropic AI.";

    return {
      classification: parsed.classification,
      reason,
      isAngry: Boolean(parsed.isAngry),
      source: "anthropic",
    };
  } catch (err) {
    console.warn("[ai-reply] Anthropic classification failed, using fallback:", err);
    return classifyReplyFallback(input);
  } finally {
    clearTimeout(timeout);
  }
}
