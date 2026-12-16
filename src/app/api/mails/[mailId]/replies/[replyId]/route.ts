import { NextResponse } from "next/server";
import { z } from "zod";
import { ReplyOutcome, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { getAuthorizedMailDetail } from "@/lib/mail-access";

const overrideSchema = z.object({
  classification: z.enum(["ACCEPTED", "REJECTED", "NEEDS_FOLLOW_UP"]),
  overrideReason: z.string().trim().max(500).optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ mailId: string; replyId: string }> },
) {
  const guard = await requireApiAuth({ roles: [Role.STAFF, Role.MANAGER, Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  const { mailId, replyId } = await context.params;
  const access = await getAuthorizedMailDetail(mailId, {
    id: auth.user.id,
    role: auth.user.role,
    companyId: auth.user.companyId,
  });

  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  const body = await req.json().catch(() => null);
  const parsed = overrideSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid reply classification." },
      { status: 400 },
    );
  }

  const companyId = auth.user.companyId!;
  const tenantDb = forTenant(companyId);

  const existing = await tenantDb.mailReply.findUnique({
    where: { id: replyId },
    select: {
      id: true,
      mailId: true,
      recipientId: true,
      classification: true,
      classificationReason: true,
    },
  });

  if (!existing || existing.mailId !== mailId) {
    return NextResponse.json({ error: "Reply not found." }, { status: 404 });
  }

  const nextOutcome = parsed.data.classification as ReplyOutcome;
  const now = new Date();
  const reasonNote = parsed.data.overrideReason?.trim() || null;

  const updated = await prisma.$transaction(async (tx) => {
    const saved = await tx.mailReply.update({
      where: { id: replyId },
      data: {
        classification: nextOutcome,
        classificationSource: "manual_override",
        overriddenById: auth.user.id,
        overriddenAt: now,
        overrideReason: reasonNote,
      },
      include: {
        overriddenBy: { select: { id: true, name: true, role: true } },
      },
    });

    if (existing.recipientId) {
      const latestForRecipient = await tx.mailReply.findFirst({
        where: { companyId, recipientId: existing.recipientId },
        orderBy: { receivedAt: "desc" },
        select: { classification: true },
      });
      await tx.recipient.update({
        where: { id: existing.recipientId },
        data: {
          replyOutcome: latestForRecipient?.classification ?? nextOutcome,
        },
      });
    }

    await tx.approvalEvent.create({
      data: {
        companyId,
        mailId,
        actorId: auth.user.id,
        action: "REPLY_LABEL_OVERRIDDEN",
        note: `Changed reply label from ${existing.classification} to ${nextOutcome}${reasonNote ? ` (${reasonNote})` : ""}.`,
      },
    });

    return saved;
  });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action: "MAIL_REPLY_LABEL_OVERRIDDEN",
    targetType: "MailReply",
    targetId: replyId,
    metadata: {
      mailId,
      fromLabel: existing.classification,
      toLabel: nextOutcome,
      overrideReason: reasonNote,
    },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ reply: updated });
}
