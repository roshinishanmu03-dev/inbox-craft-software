import { NextResponse } from "next/server";
import { z } from "zod";
import { ApprovalLevel, MailStatus, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { enqueueMailSend } from "@/lib/jobs";
import { assertCompanyActiveAndMonthlyEmailQuota } from "@/lib/company-limits";

const patchManagerMailSchema = z.object({
  action: z.enum(["SAVE_DRAFT", "RESUBMIT"]),
  subject: z.string().trim().min(1).max(250),
  body: z.string().trim().min(1).max(30000),
  note: z.string().trim().max(2000).optional(),
});

export async function PATCH(req: Request, context: { params: Promise<{ mailId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.MANAGER] });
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
    include: { versions: { orderBy: { versionNumber: "desc" }, take: 1 } },
  });

  if (!existing || existing.authorId !== auth.user.id) {
    return NextResponse.json({ error: "Mail not found." }, { status: 404 });
  }

  if (
    existing.status !== MailStatus.DRAFT &&
    existing.status !== MailStatus.CHANGES_REQUESTED &&
    existing.status !== MailStatus.REJECTED
  ) {
    return NextResponse.json(
      { error: `Mail in status ${existing.status} cannot be edited.` },
      { status: 400 },
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = patchManagerMailSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid mail update." }, { status: 400 });
  }

  const rules = await tenantDb.mailTypeRule.findMany({ select: { type: true, level: true } });
  const ruleLevel =
    rules.find((r) => r.type.toLowerCase() === existing.type.toLowerCase())?.level ??
    ApprovalLevel.MANAGER;

  let nextStatus: MailStatus = existing.status;
  if (parsed.data.action === "RESUBMIT") {
    const quota = await assertCompanyActiveAndMonthlyEmailQuota(
      companyId,
      existing.status === MailStatus.DRAFT ? existing.recipientCount : 0,
    );
    if (!quota.ok) {
      return NextResponse.json({ error: quota.error }, { status: quota.status });
    }
    if (existing.scope === "INTERNAL" || ruleLevel === ApprovalLevel.MANAGER) {
      nextStatus = MailStatus.APPROVED;
    } else {
      nextStatus = MailStatus.WAITING_HR;
    }
  }

  const nextVersion = (existing.versions[0]?.versionNumber ?? 0) + 1;

  const updated = await prisma.$transaction(async (tx) => {
    const m = await tx.mail.update({
      where: { id: existing.id },
      data: {
        subject: parsed.data.subject,
        body: parsed.data.body,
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

    if (parsed.data.note?.trim()) {
      await tx.mailNote.create({
        data: {
          companyId,
          mailId: existing.id,
          authorId: auth.user.id,
          toRole: Role.HR,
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
            : nextStatus === MailStatus.WAITING_HR
              ? "MANAGER_RESUBMITTED_TO_HR"
              : "MANAGER_DIRECT_APPROVED",
        note: parsed.data.note?.trim() || null,
      },
    });

    return m;
  });

  if (nextStatus === MailStatus.APPROVED) {
    await enqueueMailSend(updated.id, companyId, {
      immediate: true,
    });
  }

  const finalMail = await prisma.mail.findUnique({ where: { id: updated.id } });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action:
      parsed.data.action === "RESUBMIT" ? "MANAGER_MAIL_RESUBMITTED" : "MANAGER_DRAFT_UPDATED",
    targetType: "Mail",
    targetId: updated.id,
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ mail: finalMail ?? updated, versionNumber: nextVersion });
}
