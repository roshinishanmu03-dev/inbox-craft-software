import { GeminiProvider } from "@/lib/ai/gemini-provider";
import { checkMailQuality } from "@/lib/ai/quality";
import type { GeneratedMailResult, MailGenerationInput, MailStyleExample } from "@/lib/ai/types";

export interface GenerateMailContext {
  companyName: string;
  senderName: string;
  scope: "INTERNAL" | "EXTERNAL";
  type: string;
  modelTier: "fast" | "quality";
  templateSubject?: string;
  templateBody?: string;
  styleExamples?: MailStyleExample[];
  avoidRules?: string[];
}

function stripRecipientPrivateData(text: string): string {
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "")
    .replace(/\b(?:recipient|customer|employee|candidate)\s*name\s*[:=-][^\n,.]*/gi, "")
    .trim();
}

function normalizeFallbackTemplate(
  text: string,
  context: GenerateMailContext,
  input: MailGenerationInput,
): string {
  const keyPoints = input.keyPoints.join("\n");
  return text
    .replace(/\{\{name\}\}|\{name\}/gi, "{name}")
    .replace(/\{\{company\}\}|\{company\}/gi, "{company}")
    .replace(/\{\{contact\}\}/gi, "{name}")
    .replace(/\{\{purpose\}\}/gi, input.purpose)
    .replace(/\{\{keyPoints\}\}/gi, keyPoints)
    .replace(/\{\{sender\}\}/gi, context.senderName)
    .replace(/\{\{myCompany\}\}/gi, context.companyName)
    .replace(/\{\{tone\}\}/gi, input.tone)
    .replace(/\{[^{}]+\}/g, "")
    .replace(/\{\{[^{}]+\}\}/g, "")
    .trim();
}

function fallbackResult(
  context: GenerateMailContext,
  input: MailGenerationInput,
  reason: string,
): GeneratedMailResult {
  const keyPoints = input.keyPoints.join("\n");
  let subject = `${input.purpose} — {company}`.slice(0, 60);
  let body = `Hello {name},\n\n${input.purpose}.\n\n${keyPoints || "Please review the next steps with the relevant team."}\n\n${input.callToAction}\n\nBest regards,\n${context.senderName}\n${context.companyName}`;

  if (context.templateSubject || context.templateBody) {
    subject =
      normalizeFallbackTemplate(context.templateSubject || subject, context, input) || subject;
    body = normalizeFallbackTemplate(context.templateBody || body, context, input);
  }

  return {
    subject: subject.slice(0, 60),
    body,
    source: "template_fallback",
    fallbackReason: reason,
    attempts: 3,
    model: "template",
  };
}

export async function generateMailWithQuality(
  input: MailGenerationInput,
  context: GenerateMailContext,
): Promise<GeneratedMailResult> {
  const fastModel = process.env.GEMINI_MODEL_FAST?.trim();
  const qualityModel = process.env.GEMINI_MODEL_QUALITY?.trim();
  const model = context.modelTier === "quality" ? qualityModel : fastModel;

  if (!process.env.GEMINI_API_KEY?.trim()) {
    return fallbackResult(context, input, "GEMINI_API_KEY is not configured.");
  }
  if (!model) {
    return fallbackResult(
      context,
      input,
      context.modelTier === "quality"
        ? "GEMINI_MODEL_QUALITY is not configured."
        : "GEMINI_MODEL_FAST is not configured.",
    );
  }

  const styleExamples = (context.styleExamples || [])
    .slice(0, 3)
    .map(
      (example, index) =>
        `Example ${index + 1} (${example.audience}, ${example.mailType})\nSubject: ${example.subject}\n${example.body}`,
    )
    .join("\n\n");
  const avoidRules = (context.avoidRules || [])
    .slice(0, 10)
    .map((rule) => `- Avoid: ${rule}`)
    .join("\n");

  const systemPrompt = [
    "You write approved, accurate B2B email for Inbox Craft.",
    "Never include recipient email addresses or recipient names.",
    "Use only {name} and {company} placeholders. Do not use braces, square brackets, angle brackets, TBD, or invented placeholders.",
    "Never invent facts, dates, prices, commitments, SLA numbers, security claims, or recipient details.",
    "Keep the subject at most 60 characters.",
    "Use exactly one call to action. Repeat the supplied call to action exactly once in the body.",
    "Do not use the spam words: free, urgent, 100% guarantee, act now.",
    styleExamples ? `Approved company voice examples:\n${styleExamples}` : "",
    avoidRules ? `Company avoid rules:\n${avoidRules}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const keyPoints = stripRecipientPrivateData(input.keyPoints.join("\n"));
  const userPrompt = [
    `Purpose: ${stripRecipientPrivateData(input.purpose)}`,
    `Audience: ${input.audience}`,
    `Tone: ${input.tone}`,
    `Language: ${input.language}`,
    `Length preset: ${input.lengthPreset}`,
    `Mail type: ${context.type}`,
    `Scope: ${context.scope}`,
    `Key points:\n${keyPoints || "No additional key points supplied."}`,
    `Call to action (repeat exactly once): ${input.callToAction}`,
  ].join("\n");

  const provider = new GeminiProvider();
  let previousFailures: string[] = [];

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const retryPrompt = previousFailures.length
      ? `${userPrompt}\n\nThe previous output failed these checks. Correct all failures exactly:\n${previousFailures.map((failure) => `- ${failure}`).join("\n")}`
      : userPrompt;

    try {
      const result = await provider.generate({
        model,
        systemPrompt,
        userPrompt: retryPrompt,
      });
      previousFailures = checkMailQuality(result.subject, result.body, input);
      if (previousFailures.length === 0) {
        return {
          ...result,
          source: "gemini",
          attempts: attempt,
          model,
        };
      }
    } catch (error) {
      previousFailures = [error instanceof Error ? error.message : "Gemini generation failed."];
    }
  }

  return fallbackResult(
    context,
    input,
    `Gemini failed quality checks after 3 attempts: ${previousFailures.join(" ")}`,
  );
}
