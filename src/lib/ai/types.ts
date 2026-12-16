import { z } from "zod";

export const mailGenerationSchema = z.object({
  purpose: z.string().trim().min(2).max(300),
  audience: z.enum(["customer", "employee", "vendor", "candidate"]),
  tone: z.enum(["friendly", "formal", "short", "firm"]),
  language: z.enum(["English", "Tamil", "Tanglish"]),
  lengthPreset: z.enum(["short", "medium", "long"]),
  keyPoints: z.array(z.string().trim().min(1).max(500)).max(12).default([]),
  callToAction: z.string().trim().min(3).max(300),
});

export type MailGenerationInput = z.infer<typeof mailGenerationSchema>;

export interface MailAIProvider {
  generate(input: {
    model: string;
    systemPrompt: string;
    userPrompt: string;
  }): Promise<{ subject: string; body: string }>;
}

export interface MailStyleExample {
  mailType: string;
  audience: string;
  subject: string;
  body: string;
}

export interface GeneratedMailResult {
  subject: string;
  body: string;
  source: "gemini" | "template_fallback";
  fallbackReason?: string;
  attempts: number;
  model: string;
}
