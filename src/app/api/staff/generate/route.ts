import { NextResponse } from "next/server";
import { z } from "zod";
import { Role } from "@prisma/client";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { generateMailDraft } from "@/lib/ai-mail";

const generateSchema = z.object({
  scope: z.enum(["INTERNAL", "EXTERNAL"]).default("EXTERNAL"),
  type: z.string().trim().min(1, "Mail type is required.").max(100),
  purpose: z.string().trim().min(2, "Purpose is required.").max(300),
  tone: z.string().trim().min(2, "Tone is required.").max(60),
  recipientCompany: z.string().trim().max(150).optional().default(""),
  contact: z.string().trim().max(150).optional().default(""),
  keyPoints: z.string().trim().max(3000).optional().default(""),
  templateId: z.string().trim().optional(),
  format: z
    .enum([
      "Professional email",
      "Concise email",
      "Sales email",
      "Follow-up email",
      "Formal notice",
      "Incident update",
      "Technical proposal",
      "Executive summary",
    ])
    .optional()
    .default("Professional email"),
  length: z.enum(["Short", "Medium", "Detailed"]).optional().default("Medium"),
  industry: z.string().trim().max(100).optional().default(""),
  callToAction: z.string().trim().max(300).optional().default(""),
  language: z.string().trim().max(50).optional().default("English"),
});

export async function POST(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.STAFF] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = generateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid generation request." },
      { status: 400 },
    );
  }

  const tenantDb = forTenant(auth.user.companyId);
  let templateSubject: string | undefined;
  let templateBody: string | undefined;

  if (parsed.data.templateId) {
    const template = await tenantDb.template.findUnique({
      where: { id: parsed.data.templateId },
    });
    if (!template) {
      return NextResponse.json({ error: "Template not found in your company." }, { status: 404 });
    }
    templateSubject = template.subject;
    templateBody = template.body;
  }

  const result = await generateMailDraft({
    companyName: auth.company?.name || "Company",
    senderName: auth.user.name,
    scope: parsed.data.scope,
    type: parsed.data.type,
    purpose: parsed.data.purpose,
    tone: parsed.data.tone,
    recipientCompany: parsed.data.recipientCompany,
    contact: parsed.data.contact,
    keyPoints: parsed.data.keyPoints,
    templateSubject,
    templateBody,
    format: parsed.data.format,
    length: parsed.data.length,
    industry: parsed.data.industry,
    callToAction: parsed.data.callToAction,
    language: parsed.data.language,
  });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId: auth.user.companyId,
    actorId: auth.user.id,
    action: "AI_MAIL_GENERATED",
    targetType: "MailDraft",
    metadata: { source: result.source, type: parsed.data.type, scope: parsed.data.scope },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json(result);
}
