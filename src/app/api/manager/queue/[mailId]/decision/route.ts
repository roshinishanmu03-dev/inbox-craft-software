import { NextResponse } from "next/server";
import { z } from "zod";
import { ApprovalLevel, MailScope, MailStatus, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { enqueueMailSend } from "@/lib/jobs";

const decisionSchema = z.object({
  action: z.enum(["APPROVE", "REJECT", "REQUEST_CHANGES", "REQUEST_HR"]),
  reason: z.string().trim().max(2000).optional(),
  note: z.string().trim().max(2000).optional(),
});

export async function POST(req: Request, context: { params: Promise<{ mailId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.MANAGER] });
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

  if (mail.scope !== MailScope.EXTERNAL || mail.status !== MailStatus.WAITING_MANAGER) {
    return NextResponse.json(
      { error: `Mail in status ${mail.status} is not awaiting manager review.` },
      { status: 400 },
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = decisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid decision payload." },
      { status: 400 },
    );
  }

  const rules = await tenantDb.mailTypeRule.findMany({
    select: { type: true, level: true },
  });
  const matchedRule = rules.find((r) => r.type.toLowerCase() === mail.type.toLowerCase());
  const ruleLevel = matchedRule?.level ?? ApprovalLevel.MANAGER;

  const { action } = parsed.data;
  const noteText = (parsed.data.note || parsed.data.reason || "").trim();

  // SERVER-SIDE RULE ENFORCEMENT: Manager CANNOT approve HR-level mail types
  if (ruleLevel === ApprovalLevel.HR && action === "APPROVE") {
    return NextResponse.json(
      {
        error:
          "Forbidden: HR-level mail types cannot be approved by a manager. Request HR approval instead.",
      },
      { status: 403 },
    );
  }

  if (action === "REJECT" && !noteText) {
    return NextResponse.json({ error: "A rejection reason is required." }, { status: 400 });
  }

  if (action === "REQUEST_CHANGES" && !noteText) {
    return NextResponse.json(
      { error: "Please write a note explaining the requested changes." },
      { status: 400 },
    );
  }

  if (ruleLevel !== ApprovalLevel.HR && action === "REQUEST_HR") {
    return NextResponse.json(
      { error: "Only HR-level mail types require escalation to HR." },
      { status: 400 },
    );
  }

  const nextStatus =
    action === "APPROVE"
      ? MailStatus.APPROVED
      : action === "REJECT"
        ? MailStatus.REJECTED
        : action === "REQUEST_CHANGES"
          ? MailStatus.CHANGES_REQUESTED
          : MailStatus.WAITING_HR;

  const eventAction =
    action === "APPROVE"
      ? "MANAGER_APPROVED"
      : action === "REJECT"
        ? "MANAGER_REJECTED"
        : action === "REQUEST_CHANGES"
          ? "CHANGES_REQUESTED"
          : "ESCALATED_TO_HR";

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
          toRole: action === "REQUEST_HR" ? Role.HR : Role.STAFF,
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

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action: eventAction,
    targetType: "Mail",
    targetId: mail.id,
    metadata: { ruleLevel, nextStatus },
    ipAddress: ctx.ipAddress,
  });

  if (nextStatus === MailStatus.APPROVED) {
    await enqueueMailSend(mail.id, companyId);
    const refreshed = await prisma.mail.findUnique({ where: { id: mail.id } });
    return NextResponse.json({ mail: refreshed ?? updated });
  }

  return NextResponse.json({ mail: updated });
}
