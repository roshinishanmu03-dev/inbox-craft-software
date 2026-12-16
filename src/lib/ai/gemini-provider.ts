import { GoogleGenAI } from "@google/genai";
import type { MailAIProvider } from "@/lib/ai/types";

export class GeminiProvider implements MailAIProvider {
  async generate(input: { model: string; systemPrompt: string; userPrompt: string }) {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) throw new Error("GEMINI_API_KEY is not configured");

    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: input.model,
      contents: input.userPrompt,
      config: {
        systemInstruction: input.systemPrompt,
        temperature: 0.35,
        topP: 0.9,
        maxOutputTokens: 1800,
        responseMimeType: "application/json",
        responseJsonSchema: {
          type: "object",
          properties: {
            subject: { type: "string" },
            body: { type: "string" },
          },
          required: ["subject", "body"],
          additionalProperties: false,
        },
      },
    });

    const raw = response.text?.trim();
    if (!raw) throw new Error("Gemini returned an empty response");

    const cleaned = raw
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
    const parsed = JSON.parse(cleaned) as { subject?: unknown; body?: unknown };
    if (typeof parsed.subject !== "string" || typeof parsed.body !== "string") {
      throw new Error("Gemini returned invalid subject or body fields");
    }

    return { subject: parsed.subject.trim(), body: parsed.body.trim() };
  }
}
