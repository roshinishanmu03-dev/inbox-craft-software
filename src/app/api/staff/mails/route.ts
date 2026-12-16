import { NextResponse } from "next/server";
import { z } from "zod";
import { MailScope, MailStatus, Role, UserStatus } from "@prisma/client";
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

const createMailSchema = z.object({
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

export async function GET(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.STAFF] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const url = new URL(req.url);
  const statusParam = url.searchParams.get("status")?.trim();
  const statusFilter =
    statusParam && Object.values(MailStatus).includes(statusParam as MailStatus)
      ? (statusParam as MailStatus)
      : undefined;

  const tenantDb = forTenant(auth.user.companyId);
  const mails = await tenantDb.mail.findMany({
    where: {
      authorId: auth.user.id,
      ...(statusFilter ? { status: statusFilter } : {}),
    },
    orderBy: { updatedAt: "desc" },
    take: 100,
    include: {
      _count: { select: { versions: true, notes: true, replies: true } },
      notes: {
        orderBy: { createdAt: "desc" },
        take: 1,
        include: { author: { select: { name: true, role: true } } },
      },
    },
  });

  return NextResponse.json({ mails });
}

export async function POST(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.STAFF] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const companyId = auth.user.companyId;
  const body = await req.json().catch(() => null);
  const parsed = createMailSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid mail payload." },
      { status: 400 },
    );
  }

  const recipients = dedupeRecipients(parsed.data.recipients);

  if (parsed.data.action === "SUBMIT" && recipients.length === 0) {
    return NextResponse.json(
      { error: "At least one valid recipient is required before submitting." },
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
    const recipientEmails = recipients.map((r) => r.email);
    const matchingColleagues = await tenantDb.user.findMany({
      where: {
        email: { in: recipientEmails },
        status: UserStatus.ACTIVE,
      },
      select: { email: true, name: true },
    });
    const allowedSet = new Set(matchingColleagues.map((u) => u.email.toLowerCase()));
    const invalidExternal = recipientEmails.filter((e) => !allowedSet.has(e));
    if (invalidExternal.length > 0) {
      return NextResponse.json(
        {
          error: `Internal mail recipients must belong to your company (${invalidExternal[0]}).`,
        },
        { status: 400 },
      );
    }
  }

  const targetStatus: MailStatus =
    parsed.data.action === "SAVE_DRAFT"
      ? MailStatus.DRAFT
      : parsed.data.scope === "INTERNAL"
        ? MailStatus.APPROVED
        : MailStatus.WAITING_MANAGER;

  const approvalAction =
    parsed.data.action === "SAVE_DRAFT"
      ? "DRAFT_SAVED"
      : parsed.data.scope === "INTERNAL"
        ? "INTERNAL_APPROVED_FOR_SEND"
        : "SUBMITTED_TO_MANAGER";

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
    await enqueueMailSend(created.id, companyId, { immediate: true });
  }

  const finalMail = await prisma.mail.findUnique({ where: { id: created.id } });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action:
      parsed.data.action === "SAVE_DRAFT"
        ? "MAIL_DRAFT_SAVED"
        : targetStatus === MailStatus.APPROVED
          ? "INTERNAL_MAIL_SENT"
          : "MAIL_SUBMITTED",
    targetType: "Mail",
    targetId: created.id,
    metadata: {
      scope: created.scope,
      type: created.type,
      recipientCount: created.recipientCount,
      status: finalMail?.status ?? created.status,
    },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ mail: finalMail ?? created }, { status: 201 });
}
