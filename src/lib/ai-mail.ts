export interface GenerateMailInput {
  companyName: string;
  senderName: string;
  scope: "INTERNAL" | "EXTERNAL";
  type: string;
  purpose: string;
  tone: string;
  recipientCompany?: string;
  contact?: string;
  keyPoints?: string;
  templateSubject?: string;
  templateBody?: string;
  format?:
    | "Professional email"
    | "Concise email"
    | "Sales email"
    | "Follow-up email"
    | "Formal notice"
    | "Incident update"
    | "Technical proposal"
    | "Executive summary";
  length?: "Short" | "Medium" | "Detailed";
  industry?: string;
  callToAction?: string;
  language?: string;
}

export interface GeneratedMailOutput {
  subject: string;
  body: string;
  source: "gemini" | "anthropic" | "template_fallback";
  fallbackReason?: string;
}

function interpolateTemplate(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => vars[key] ?? "");
}

export function buildTemplateFallback(input: GenerateMailInput): {
  subject: string;
  body: string;
} {
  const contactName =
    input.contact?.trim() ||
    (input.recipientCompany?.trim() ? `${input.recipientCompany.trim()} Team` : "Team");
  const companyTarget = input.recipientCompany?.trim() || "your team";
  const purpose = input.purpose.trim() || `${input.type} update`;
  const tone = input.tone.trim() || "Professional";
  const keyPoints = input.keyPoints?.trim() || "- Sharing the latest update and next steps.";

  if (input.templateSubject && input.templateBody) {
    const vars: Record<string, string> = {
      company: companyTarget,
      contact: contactName,
      purpose,
      keyPoints,
      sender: input.senderName,
      myCompany: input.companyName,
      tone,
    };
    return {
      subject: interpolateTemplate(input.templateSubject, vars),
      body: interpolateTemplate(input.templateBody, vars),
    };
  }

  const greeting =
    tone.toLowerCase() === "warm" || tone.toLowerCase() === "friendly"
      ? `Hi ${contactName},`
      : `Hello ${contactName},`;

  const closing =
    tone.toLowerCase() === "firm"
      ? `Please confirm receipt and share an update at your earliest convenience.\n\nRegards,\n${input.senderName}\n${input.companyName}`
      : `Please let me know if you have any questions or would like to discuss further.\n\nBest regards,\n${input.senderName}\n${input.companyName}`;

  const subject =
    input.scope === "EXTERNAL" && input.recipientCompany?.trim()
      ? `${purpose} — ${input.recipientCompany.trim()}`
      : `${purpose}`;

  const body = `${greeting}\n\nI am reaching out regarding ${purpose} (${input.type}).\n\nKey details:\n${keyPoints}\n\n${closing}`;

  return { subject, body };
}

async function callGemini(
  systemPrompt: string,
  userPrompt: string,
): Promise<{ subject: string; body: string }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured");

  const model = process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0.35,
            topP: 0.9,
            maxOutputTokens: 1200,
            responseMimeType: "application/json",
          },
        }),
        signal: controller.signal,
      },
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Gemini API returned ${res.status}: ${errText.slice(0, 200)}`);
    }

    const payload = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = payload.candidates?.[0]?.content?.parts
      ?.map((part) => part.text || "")
      .join("\n")
      .trim();
    if (!rawText) throw new Error("Empty response from Gemini API");

    const cleaned = rawText
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
    const parsed = JSON.parse(cleaned) as { subject?: unknown; body?: unknown };
    if (typeof parsed.subject !== "string" || typeof parsed.body !== "string") {
      throw new Error("Gemini response missing subject or body strings");
    }

    return { subject: parsed.subject.trim(), body: parsed.body.trim() };
  } finally {
    clearTimeout(timeout);
  }
}

async function callAnthropicMessages(
  systemPrompt: string,
  userPrompt: string,
): Promise<{ subject: string; body: string }> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("ANTHROPIC_API_KEY is not configured");
  }

  const model = process.env.ANTHROPIC_MODEL?.trim() || "claude-3-5-sonnet-latest";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);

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
        max_tokens: 800,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }],
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Anthropic API returned ${res.status}: ${errText.slice(0, 200)}`);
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
    const parsed = JSON.parse(cleaned) as { subject?: unknown; body?: unknown };

    if (typeof parsed.subject !== "string" || typeof parsed.body !== "string") {
      throw new Error("Anthropic response missing subject or body strings");
    }

    return {
      subject: parsed.subject.trim(),
      body: parsed.body.trim(),
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function generateMailDraft(input: GenerateMailInput): Promise<GeneratedMailOutput> {
  const systemPrompt =
    'You are a senior IT sales and technical communications specialist for Inbox Craft. Write clear, accurate, action-oriented business email for a real IT company workflow. Never invent facts, deadlines, prices, commitments, SLA figures, security certifications, incident causes, versions, or recipient details. Use only the supplied purpose and key points. For technical or operational mail, clearly state status, impact, next step, owner, and timing only when timing was supplied. For sales mail, lead with business value, identify the problem, explain the proposed next step, and end with one clear CTA. Avoid hype, buzzword density, internal jargon, placeholders, markdown fences, and unsupported guarantees. Keep the subject concise and specific, under 80 characters. Return ONLY valid JSON with exactly keys "subject" and "body". Use plain text paragraphs and a professional sign-off.';

  const userPrompt = [
    `Sender: ${input.senderName} at ${input.companyName}`,
    `Scope: ${input.scope}`,
    `Mail type: ${input.type}`,
    `Purpose: ${input.purpose}`,
    `Write for an IT audience with the appropriate level of technical specificity.`,
    `If the mail is an incident update, separate Current status, Business impact, and Next update without inventing unavailable details.`,
    `Tone: ${input.tone}`,
    `Format: ${input.format || "Professional email"}. Apply the format structure naturally: sales emails need value and one CTA; follow-ups need a concise reminder and next step; incident updates need Current status, Impact, and Next update; technical proposals need objective, approach, dependencies, timeline if supplied, and next step; executive summaries need 3 concise sections: situation, key points, decision/request.`,
    `Length: ${input.length || "Medium"} (${input.length === "Short" ? "roughly 80-120 words" : input.length === "Detailed" ? "roughly 220-300 words" : "roughly 130-180 words"}).`,
    input.industry ? `Industry: ${input.industry}` : null,
    input.callToAction ? `Call to action: ${input.callToAction}` : null,
    `Language: ${input.language || "English"}`,
    input.recipientCompany ? `Recipient company: ${input.recipientCompany}` : null,
    input.contact ? `Recipient contact: ${input.contact}` : null,
    input.keyPoints ? `Key points:\n${input.keyPoints}` : null,
    input.templateBody
      ? `Reference template:\nSubject: ${input.templateSubject ?? ""}\n${input.templateBody}`
      : null,
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const aiResult = await callGemini(systemPrompt, userPrompt);
    return { ...aiResult, source: "gemini" };
  } catch (geminiErr) {
    try {
      const aiResult = await callAnthropicMessages(systemPrompt, userPrompt);
      return { ...aiResult, source: "anthropic" };
    } catch (anthropicErr) {
      const fallback = buildTemplateFallback(input);
      return {
        ...fallback,
        source: "template_fallback",
        fallbackReason: `${geminiErr instanceof Error ? geminiErr.message : "Gemini unavailable"}; ${anthropicErr instanceof Error ? anthropicErr.message : "Anthropic unavailable"}`,
      };
    }
  }
}

export async function generateLeaveRequestDraft(input: {
  companyName: string;
  staffName: string;
  startDate: string;
  endDate: string;
  reason: string;
}): Promise<GeneratedMailOutput> {
  return generateMailDraft({
    companyName: input.companyName,
    senderName: input.staffName,
    scope: "INTERNAL",
    type: "leave request",
    purpose: `Leave request from ${input.startDate} to ${input.endDate}`,
    tone: "Polite and professional",
    contact: "Manager & HR Team",
    keyPoints: `Dates: ${input.startDate} to ${input.endDate}\nReason: ${input.reason}`,
    templateSubject: `Leave Request: ${input.staffName} (${input.startDate} to ${input.endDate})`,
    templateBody: `Dear Manager and HR Team,\n\nI would like to request leave from ${input.startDate} to ${input.endDate}.\n\nReason: ${input.reason}\n\nI will ensure my responsibilities are covered before my absence. Thank you for considering my request.\n\nBest regards,\n${input.staffName}\n${input.companyName}`,
  });
}
