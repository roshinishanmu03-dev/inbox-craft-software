import { NextResponse } from "next/server";
import { z } from "zod";
import { ApprovalLevel, MailScope, MailStatus, Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { enqueueMailSend } from "@/lib/jobs";
import { buildMailReplyToAddress } from "@/lib/reply-to";
import { assertCompanyActiveAndMonthlyEmailQuota } from "@/lib/company-limits";

const recipientSchema = z.object({
  email: z.string().trim().email(),
  name: z.string().trim().max(150).optional(),
  company: z.string().trim().max(150).optional(),
  isImportant: z.boolean().optional(),
});

const createManagerMailSchema = z.object({
  action: z.enum(["SAVE_DRAFT", "SUBMIT"]),
  scope: z.enum(["INTERNAL", "EXTERNAL"]),
  type: z.string().trim().min(1, "Mail type is required.").max(100),
  purpose: z.string().trim().max(300).optional(),
  tone: z.string().trim().max(60).optional(),
  recipientCompany: z.string().trim().max(150).optional(),
  contactName: z.string().trim().max(150).optional(),
  keyPoints: z.string().trim().max(3000).optional(),
  subject: z.string().trim().min(1, "Subject is required.").max(250),
  body: z.string().trim().min(1, "Body is required.").max(30000),
  recipients: z.array(recipientSchema).max(5000).default([]),
});

function dedupeRecipients(
  items: Array<{ email: string; name?: string; company?: string; isImportant?: boolean }>,
) {
  const seen = new Set<string>();
  const out: Array<{ email: string; name?: string; company?: string; isImportant: boolean }> = [];
  for (const r of items) {
    const email = r.email.trim().toLowerCase();
    if (seen.has(email)) continue;
    seen.add(email);
    out.push({
      email,
      name: r.name?.trim() || undefined,
      company: r.company?.trim() || undefined,
      isImportant: Boolean(r.isImportant),
    });
  }
  return out;
}

export async function POST(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.MANAGER] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const companyId = auth.user.companyId;
  const body = await req.json().catch(() => null);
  const parsed = createManagerMailSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid mail payload." },
      { status: 400 },
    );
  }

  const recipients = dedupeRecipients(parsed.data.recipients);
  if (parsed.data.action === "SUBMIT" && recipients.length === 0) {
    return NextResponse.json(
      { error: "At least one valid recipient is required before sending." },
      { status: 400 },
    );
  }

  if (parsed.data.action === "SUBMIT") {
    const quota = await assertCompanyActiveAndMonthlyEmailQuota(companyId, recipients.length);
    if (!quota.ok) {
      return NextResponse.json({ error: quota.error }, { status: quota.status });
    }
  }

  const tenantDb = forTenant(companyId);

  if (parsed.data.scope === "INTERNAL" && parsed.data.action === "SUBMIT") {
    const emails = recipients.map((r) => r.email);
    const matching = await tenantDb.user.findMany({
      where: { email: { in: emails }, status: UserStatus.ACTIVE },
      select: { email: true },
    });
    const allowed = new Set(matching.map((u) => u.email.toLowerCase()));
    const invalid = emails.filter((e) => !allowed.has(e));
    if (invalid.length > 0) {
      return NextResponse.json(
        { error: `Internal mail recipients must belong to your company (${invalid[0]}).` },
        { status: 400 },
      );
    }
  }

  const rules = await tenantDb.mailTypeRule.findMany({ select: { type: true, level: true } });
  const ruleLevel =
    rules.find((r) => r.type.toLowerCase() === parsed.data.type.toLowerCase())?.level ??
    ApprovalLevel.MANAGER;

  let targetStatus: MailStatus = MailStatus.DRAFT;
  let approvalAction = "DRAFT_SAVED";

  if (parsed.data.action === "SUBMIT") {
    if (parsed.data.scope === "INTERNAL") {
      targetStatus = MailStatus.APPROVED;
      approvalAction = "INTERNAL_APPROVED_FOR_SEND";
    } else if (ruleLevel === ApprovalLevel.HR) {
      // Manager's own HR-level external mail MUST go to HR
      targetStatus = MailStatus.WAITING_HR;
      approvalAction = "MANAGER_SUBMITTED_TO_HR";
    } else {
      // Manager's own MANAGER-level external mail sends via engine
      targetStatus = MailStatus.APPROVED;
      approvalAction = "MANAGER_DIRECT_APPROVED";
    }
  }

  const created = await prisma.$transaction(async (tx) => {
    const mail = await tx.mail.create({
      data: {
        companyId,
        authorId: auth.user.id,
        scope: parsed.data.scope as MailScope,
        type: parsed.data.type,
        purpose: parsed.data.purpose || null,
        tone: parsed.data.tone || null,
        recipientCompany: parsed.data.recipientCompany || null,
        contactName: parsed.data.contactName || null,
        keyPoints: parsed.data.keyPoints || null,
        subject: parsed.data.subject,
        body: parsed.data.body,
        recipientCount: recipients.length,
        status: targetStatus,
      },
    });

    const mailWithReplyTo = await tx.mail.update({
      where: { id: mail.id },
      data: { replyToAddress: buildMailReplyToAddress(mail.id) },
    });

    await tx.mailVersion.create({
      data: {
        companyId,
        mailId: mail.id,
        versionNumber: 1,
        subject: parsed.data.subject,
        body: parsed.data.body,
        editedById: auth.user.id,
      },
    });

    if (recipients.length > 0) {
      await tx.recipient.createMany({
        data: recipients.map((r) => ({
          companyId,
          mailId: mail.id,
          email: r.email,
          name: r.name ?? null,
          company: r.company ?? null,
          isImportant: r.isImportant,
          deliveryStatus: "PENDING",
        })),
      });
    }

    await tx.approvalEvent.create({
      data: {
        companyId,
        mailId: mail.id,
        actorId: auth.user.id,
        action: approvalAction,
      },
    });

    return mailWithReplyTo;
  });

  if (targetStatus === MailStatus.APPROVED) {
    await enqueueMailSend(created.id, companyId, {
      immediate: true,
    });
  }

  const finalMail = await prisma.mail.findUnique({ where: { id: created.id } });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action: approvalAction,
    targetType: "Mail",
    targetId: created.id,
    metadata: {
      scope: created.scope,
      type: created.type,
      ruleLevel,
      status: finalMail?.status ?? created.status,
    },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ mail: finalMail ?? created }, { status: 201 });
}
