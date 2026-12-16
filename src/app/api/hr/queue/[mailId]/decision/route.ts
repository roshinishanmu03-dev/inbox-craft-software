import { NextResponse } from "next/server";
import { z } from "zod";
import { MailScope, MailStatus, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { enqueueMailSend } from "@/lib/jobs";
import { assertCompanyActiveAndMonthlyEmailQuota } from "@/lib/company-limits";

const hrDecisionSchema = z.object({
  action: z.enum(["APPROVE", "REJECT", "REQUEST_CHANGES"]),
  reason: z.string().trim().max(2000).optional(),
  note: z.string().trim().max(2000).optional(),
});

export async function POST(req: Request, context: { params: Promise<{ mailId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const companyId = auth.user.companyId;
  const { mailId } = await context.params;
  const tenantDb = forTenant(companyId);

  const mail = await tenantDb.mail.findUnique({ where: { id: mailId } });
  if (!mail) {
    return NextResponse.json({ error: "Mail not found." }, { status: 404 });
  }

  if (mail.authorId === auth.user.id) {
    return NextResponse.json(
      { error: "Forbidden: a user can never approve or review their own mail." },
      { status: 403 },
    );
  }

  if (mail.scope !== MailScope.EXTERNAL || mail.status !== MailStatus.WAITING_HR) {
    return NextResponse.json(
      { error: `Mail in status ${mail.status} is not awaiting HR decision.` },
      { status: 400 },
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = hrDecisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid HR decision payload." },
      { status: 400 },
    );
  }

  const { action } = parsed.data;
  const noteText = (parsed.data.note || parsed.data.reason || "").trim();

  if (action === "REJECT" && !noteText) {
    return NextResponse.json({ error: "A rejection reason is required." }, { status: 400 });
  }
  if (action === "REQUEST_CHANGES" && !noteText) {
    return NextResponse.json(
      { error: "Please provide a note explaining the requested changes." },
      { status: 400 },
    );
  }

  if (action === "APPROVE") {
    const activeCheck = await assertCompanyActiveAndMonthlyEmailQuota(companyId, 0);
    if (!activeCheck.ok) {
      return NextResponse.json({ error: activeCheck.error }, { status: activeCheck.status });
    }
  }

  const nextStatus =
    action === "APPROVE"
      ? MailStatus.APPROVED
      : action === "REJECT"
        ? MailStatus.REJECTED
        : MailStatus.CHANGES_REQUESTED;

  const eventAction =
    action === "APPROVE"
      ? "HR_APPROVED"
      : action === "REJECT"
        ? "HR_REJECTED"
        : "HR_CHANGES_REQUESTED";

  const updated = await prisma.$transaction(async (tx) => {
    const m = await tx.mail.update({
      where: { id: mail.id },
      data: { status: nextStatus },
    });

    if (noteText) {
      await tx.mailNote.create({
        data: {
          companyId,
          mailId: mail.id,
          authorId: auth.user.id,
          toRole: Role.STAFF,
          text: noteText,
        },
      });
    }

    await tx.approvalEvent.create({
      data: {
        companyId,
        mailId: mail.id,
        actorId: auth.user.id,
        action: eventAction,
        note: noteText || null,
      },
    });

    return m;
  });

  if (nextStatus === MailStatus.APPROVED) {
    await enqueueMailSend(mail.id, companyId, { immediate: true });
  }

  const finalMail = await tenantDb.mail.findUnique({ where: { id: updated.id } });
  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action: `HR_MAIL_${action}`,
    targetType: "Mail",
    targetId: mail.id,
    metadata: {
      mailType: mail.type,
      nextStatus: finalMail?.status ?? nextStatus,
      note: noteText || null,
    },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ mail: finalMail ?? updated });
}
