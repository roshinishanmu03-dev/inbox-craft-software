import { NextResponse } from "next/server";
import { z } from "zod";
import { MailStatus, Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { enqueueMailSend } from "@/lib/jobs";
import { assertCompanyActiveAndMonthlyEmailQuota } from "@/lib/company-limits";

const recipientSchema = z.object({
  email: z.string().trim().email(),
  name: z.string().trim().max(150).optional(),
  company: z.string().trim().max(150).optional(),
  isImportant: z.boolean().optional(),
});

const patchMailSchema = z.object({
  action: z.enum(["SAVE_DRAFT", "RESUBMIT"]),
  type: z.string().trim().min(1).max(100).optional(),
  purpose: z.string().trim().max(300).optional(),
  tone: z.string().trim().max(60).optional(),
  recipientCompany: z.string().trim().max(150).optional(),
  contactName: z.string().trim().max(150).optional(),
  keyPoints: z.string().trim().max(3000).optional(),
  subject: z.string().trim().min(1, "Subject is required.").max(250),
  body: z.string().trim().min(1, "Body is required.").max(30000),
  note: z.string().trim().max(2000).optional(),
  recipients: z.array(recipientSchema).max(5000).optional(),
});

const EDITABLE_STATUSES = new Set<MailStatus>([
  MailStatus.DRAFT,
  MailStatus.CHANGES_REQUESTED,
  MailStatus.REJECTED,
]);

export async function GET(_req: Request, context: { params: Promise<{ mailId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.STAFF] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const { mailId } = await context.params;
  const tenantDb = forTenant(auth.user.companyId);

  const mail = await tenantDb.mail.findUnique({
    where: { id: mailId },
    include: {
      versions: {
        orderBy: { versionNumber: "desc" },
        include: { editedBy: { select: { name: true, role: true } } },
      },
      notes: {
        orderBy: { createdAt: "asc" },
        include: { author: { select: { name: true, role: true } } },
      },
      approvalEvents: {
        orderBy: { createdAt: "asc" },
        include: { actor: { select: { name: true, role: true } } },
      },
      recipients: {
        orderBy: { createdAt: "asc" },
        take: 50,
        select: {
          id: true,
          email: true,
          name: true,
          company: true,
          deliveryStatus: true,
          notSentReason: true,
          resendMessageId: true,
          isImportant: true,
          hasReplied: true,
          lastRepliedAt: true,
          replyOutcome: true,
        },
      },
      replies: {
        orderBy: { receivedAt: "asc" },
        include: {
          overriddenBy: { select: { name: true, role: true } },
        },
      },
    },
  });

  if (!mail || mail.authorId !== auth.user.id) {
    return NextResponse.json({ error: "Mail not found." }, { status: 404 });
  }

  return NextResponse.json({ mail });
}

export async function PATCH(req: Request, context: { params: Promise<{ mailId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.STAFF] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const companyId = auth.user.companyId;
  const { mailId } = await context.params;
  const tenantDb = forTenant(companyId);

  const existing = await tenantDb.mail.findUnique({
    where: { id: mailId },
    include: {
      versions: { orderBy: { versionNumber: "desc" }, take: 1 },
    },
  });

  if (!existing || existing.authorId !== auth.user.id) {
    return NextResponse.json({ error: "Mail not found." }, { status: 404 });
  }

  if (!EDITABLE_STATUSES.has(existing.status)) {
    return NextResponse.json(
      {
        error: `Mail in status ${existing.status} cannot be edited. Only drafts, change-requested, or rejected mails can be updated.`,
      },
      { status: 400 },
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = patchMailSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid mail update." },
      { status: 400 },
    );
  }

  let dedupedRecipients: Array<{
    email: string;
    name?: string;
    company?: string;
    isImportant: boolean;
  }> | null = null;
  if (parsed.data.recipients !== undefined) {
    const seen = new Set<string>();
    dedupedRecipients = [];
    for (const r of parsed.data.recipients) {
      const email = r.email.trim().toLowerCase();
      if (seen.has(email)) continue;
      seen.add(email);
      dedupedRecipients.push({
        email,
        name: r.name?.trim() || undefined,
        company: r.company?.trim() || undefined,
        isImportant: Boolean(r.isImportant),
      });
    }
  }

  const effectiveCount = dedupedRecipients ? dedupedRecipients.length : existing.recipientCount;
  if (parsed.data.action === "RESUBMIT" && effectiveCount === 0) {
    return NextResponse.json(
      { error: "At least one recipient is required before submitting." },
      { status: 400 },
    );
  }

  if (parsed.data.action === "RESUBMIT") {
    const addedCount =
      existing.status === MailStatus.DRAFT
        ? effectiveCount
        : Math.max(0, effectiveCount - existing.recipientCount);
    const quota = await assertCompanyActiveAndMonthlyEmailQuota(companyId, addedCount);
    if (!quota.ok) {
      return NextResponse.json({ error: quota.error }, { status: quota.status });
    }
  }

  if (existing.scope === "INTERNAL" && parsed.data.action === "RESUBMIT" && dedupedRecipients) {
    const emails = dedupedRecipients.map((r) => r.email);
    const matching = await tenantDb.user.findMany({
      where: { email: { in: emails }, status: UserStatus.ACTIVE },
      select: { email: true },
    });
    const allowed = new Set(matching.map((u) => u.email.toLowerCase()));
    const outside = emails.filter((e) => !allowed.has(e));
    if (outside.length > 0) {
      return NextResponse.json(
        { error: `Internal mail recipients must belong to your company (${outside[0]}).` },
        { status: 400 },
      );
    }
  }

  const nextStatus: MailStatus =
    parsed.data.action === "SAVE_DRAFT"
      ? existing.status === MailStatus.DRAFT
        ? MailStatus.DRAFT
        : existing.status
      : existing.scope === "INTERNAL"
        ? MailStatus.APPROVED
        : MailStatus.WAITING_MANAGER;

  const nextVersion = (existing.versions[0]?.versionNumber ?? 0) + 1;

  const updated = await prisma.$transaction(async (tx) => {
    const mail = await tx.mail.update({
      where: { id: existing.id },
      data: {
        type: parsed.data.type ?? existing.type,
        purpose: parsed.data.purpose !== undefined ? parsed.data.purpose || null : existing.purpose,
        tone: parsed.data.tone !== undefined ? parsed.data.tone || null : existing.tone,
        recipientCompany:
          parsed.data.recipientCompany !== undefined
            ? parsed.data.recipientCompany || null
            : existing.recipientCompany,
        contactName:
          parsed.data.contactName !== undefined
            ? parsed.data.contactName || null
            : existing.contactName,
        keyPoints:
          parsed.data.keyPoints !== undefined ? parsed.data.keyPoints || null : existing.keyPoints,
        subject: parsed.data.subject,
        body: parsed.data.body,
        recipientCount: effectiveCount,
        status: nextStatus,
      },
    });

    await tx.mailVersion.create({
      data: {
        companyId,
        mailId: existing.id,
        versionNumber: nextVersion,
        subject: parsed.data.subject,
        body: parsed.data.body,
        editedById: auth.user.id,
      },
    });

    if (dedupedRecipients !== null) {
      await tx.recipient.deleteMany({ where: { companyId, mailId: existing.id } });
      if (dedupedRecipients.length > 0) {
        await tx.recipient.createMany({
          data: dedupedRecipients.map((r) => ({
            companyId,
            mailId: existing.id,
            email: r.email,
            name: r.name ?? null,
            company: r.company ?? null,
            isImportant: r.isImportant,
            deliveryStatus: nextStatus === MailStatus.SENT ? "SENT" : "PENDING",
          })),
        });
      }
    }

    if (parsed.data.note?.trim()) {
      await tx.mailNote.create({
        data: {
          companyId,
          mailId: existing.id,
          authorId: auth.user.id,
          toRole: Role.MANAGER,
          text: parsed.data.note.trim(),
        },
      });
    }

    await tx.approvalEvent.create({
      data: {
        companyId,
        mailId: existing.id,
        actorId: auth.user.id,
        action:
          parsed.data.action === "SAVE_DRAFT"
            ? "VERSION_SAVED"
            : nextStatus === MailStatus.APPROVED
              ? "INTERNAL_APPROVED_FOR_SEND"
              : "RESUBMITTED_TO_MANAGER",
        note: parsed.data.note?.trim() || null,
      },
    });

    return mail;
  });

  if (nextStatus === MailStatus.APPROVED) {
    await enqueueMailSend(updated.id, companyId, { immediate: true });
  }

  const finalMail = await prisma.mail.findUnique({ where: { id: updated.id } });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action: parsed.data.action === "RESUBMIT" ? "MAIL_RESUBMITTED" : "MAIL_DRAFT_UPDATED",
    targetType: "Mail",
    targetId: updated.id,
    metadata: { versionNumber: nextVersion, status: finalMail?.status ?? updated.status },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ mail: finalMail ?? updated, versionNumber: nextVersion });
}
