import { NextResponse } from "next/server";
import { z } from "zod";
import { MailScope, MailStatus, Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { generateLeaveRequestDraft } from "@/lib/ai-mail";
import { enqueueMailSend } from "@/lib/jobs";

const leaveSchema = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Valid start date (YYYY-MM-DD) is required."),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Valid end date (YYYY-MM-DD) is required."),
  reason: z.string().trim().min(3, "Please provide a reason for your leave.").max(2000),
});

export async function GET() {
  const guard = await requireApiAuth({ roles: [Role.STAFF] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const tenantDb = forTenant(auth.user.companyId);
  const leaveRequests = await tenantDb.leaveRequest.findMany({
    where: { userId: auth.user.id },
    orderBy: { createdAt: "desc" },
    include: {
      reviewedBy: { select: { name: true, role: true } },
    },
  });

  return NextResponse.json({ leaveRequests });
}

export async function POST(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.STAFF] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = leaveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid leave request." },
      { status: 400 },
    );
  }

  const start = new Date(`${parsed.data.startDate}T00:00:00.000Z`);
  const end = new Date(`${parsed.data.endDate}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return NextResponse.json(
      { error: "End date must be on or after the start date." },
      { status: 400 },
    );
  }

  const companyId = auth.user.companyId;
  const tenantDb = forTenant(companyId);

  const reviewers = await tenantDb.user.findMany({
    where: {
      role: { in: [Role.MANAGER, Role.HR] },
      status: UserStatus.ACTIVE,
    },
    select: { id: true, name: true, email: true, role: true },
  });

  const draft = await generateLeaveRequestDraft({
    companyName: auth.company?.name || "Company",
    staffName: auth.user.name,
    startDate: parsed.data.startDate,
    endDate: parsed.data.endDate,
    reason: parsed.data.reason,
  });

  const result = await prisma.$transaction(async (tx) => {
    const mail = await tx.mail.create({
      data: {
        companyId,
        authorId: auth.user.id,
        scope: MailScope.INTERNAL,
        type: "leave request",
        purpose: `Leave request (${parsed.data.startDate} to ${parsed.data.endDate})`,
        tone: "Polite",
        subject: draft.subject,
        body: draft.body,
        recipientCount: reviewers.length,
        status: MailStatus.APPROVED,
      },
    });

    await tx.mailVersion.create({
      data: {
        companyId,
        mailId: mail.id,
        versionNumber: 1,
        subject: draft.subject,
        body: draft.body,
        editedById: auth.user.id,
      },
    });

    if (reviewers.length > 0) {
      await tx.recipient.createMany({
        data: reviewers.map((rev) => ({
          companyId,
          mailId: mail.id,
          email: rev.email.toLowerCase(),
          name: rev.name,
          company: auth.company?.name ?? null,
          deliveryStatus: "PENDING",
        })),
      });
    }

    await tx.approvalEvent.create({
      data: {
        companyId,
        mailId: mail.id,
        actorId: auth.user.id,
        action: "INTERNAL_LEAVE_APPROVED_FOR_SEND",
      },
    });

    const leaveRequest = await tx.leaveRequest.create({
      data: {
        companyId,
        userId: auth.user.id,
        startDate: start,
        endDate: end,
        reason: parsed.data.reason,
        status: "PENDING",
        mailId: mail.id,
      },
    });

    return { mail, leaveRequest };
  });

  if (reviewers.length > 0) {
    await enqueueMailSend(result.mail.id, companyId, { immediate: true });
  } else {
    await prisma.mail.update({
      where: { id: result.mail.id },
      data: { status: MailStatus.SENT, sentAt: new Date() },
    });
  }

  const finalMail = await prisma.mail.findUnique({ where: { id: result.mail.id } });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action: "LEAVE_REQUEST_SUBMITTED",
    targetType: "LeaveRequest",
    targetId: result.leaveRequest.id,
    metadata: {
      startDate: parsed.data.startDate,
      endDate: parsed.data.endDate,
      recipientCount: reviewers.length,
    },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json(
    {
      leaveRequest: {
        ...result.leaveRequest,
        startDate: result.leaveRequest.startDate.toISOString(),
        endDate: result.leaveRequest.endDate.toISOString(),
        createdAt: result.leaveRequest.createdAt.toISOString(),
      },
      mail: finalMail ?? result.mail,
    },
    { status: 201 },
  );
}
