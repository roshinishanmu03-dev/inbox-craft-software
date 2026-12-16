import { NextResponse } from "next/server";
import { z } from "zod";
import { Role, UserStatus } from "@prisma/client";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { sendSystemEmail } from "@/lib/mailer";
import { dispatchAutomationEvent } from "@/lib/automation-engine";

const decideLeaveSchema = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
  note: z.string().trim().max(2000).optional().default(""),
});

export async function POST(req: Request, context: { params: Promise<{ leaveId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.MANAGER] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const companyId = auth.user.companyId;
  const { leaveId } = await context.params;
  const tenantDb = forTenant(companyId);

  const leave = await tenantDb.leaveRequest.findUnique({
    where: { id: leaveId },
    include: {
      user: { select: { id: true, name: true, email: true } },
    },
  });

  if (!leave) {
    return NextResponse.json({ error: "Leave request not found." }, { status: 404 });
  }

  if (leave.userId === auth.user.id) {
    return NextResponse.json(
      { error: "Forbidden: a user cannot approve their own leave request." },
      { status: 403 },
    );
  }

  if (leave.status !== "PENDING") {
    return NextResponse.json(
      { error: `Leave request has already been processed (${leave.status}).` },
      { status: 400 },
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = decideLeaveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid leave decision payload." }, { status: 400 });
  }

  const settings = await tenantDb.companySettings.findFirst({
    select: { leaveRequiresHrApproval: true },
  });
  const requiresHr = settings?.leaveRequiresHrApproval ?? false;

  const nextStatus =
    parsed.data.decision === "REJECT" ? "REJECTED" : requiresHr ? "WAITING_HR" : "APPROVED";

  const note = parsed.data.note.trim();

  const updated = await tenantDb.leaveRequest.update({
    where: { id: leave.id },
    data: {
      status: nextStatus,
      decisionNote: note || null,
      reviewedById: auth.user.id,
    },
  });

  // Inform BOTH the staff member and HR via internal system email
  const hrUsers = await tenantDb.user.findMany({
    where: { role: Role.HR, status: UserStatus.ACTIVE },
    select: { email: true, name: true },
  });

  const dateRange = `${leave.startDate.toISOString().slice(0, 10)} to ${leave.endDate
    .toISOString()
    .slice(0, 10)}`;

  await sendSystemEmail({
    to: leave.user.email,
    subject: `Leave request update: ${nextStatus}`,
    text: `Hello ${leave.user.name},\n\nYour leave request (${dateRange}) was reviewed by ${auth.user.name}.\nStatus: ${nextStatus}\nNote: ${note || "No additional note."}`,
    metadata: { kind: "LEAVE_DECISION_STAFF", leaveRequestId: leave.id, status: nextStatus },
  }).catch(() => undefined);

  for (const hr of hrUsers) {
    await sendSystemEmail({
      to: hr.email,
      subject: `Leave request ${nextStatus}: ${leave.user.name}`,
      text: `Hello ${hr.name},\n\n${auth.user.name} set ${leave.user.name}'s leave request (${dateRange}) to ${nextStatus}.\nNote: ${note || "No additional note."}`,
      metadata: { kind: "LEAVE_DECISION_HR", leaveRequestId: leave.id, status: nextStatus },
    }).catch(() => undefined);
  }

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action: "LEAVE_DECISION_BY_MANAGER",
    targetType: "LeaveRequest",
    targetId: leave.id,
    metadata: { decision: parsed.data.decision, status: nextStatus, requiresHr },
    ipAddress: ctx.ipAddress,
  });

  if (nextStatus === "APPROVED") {
    await dispatchAutomationEvent({
      companyId,
      eventName: "LEAVE_APPROVED",
      recipients: [{ email: leave.user.email, name: leave.user.name }],
      eventContext: {
        name: leave.user.name,
        email: leave.user.email,
        dateRange,
        event: "LEAVE_APPROVED",
      },
      actorId: auth.user.id,
    }).catch((err) => console.error("[automation:event] LEAVE_APPROVED error:", err));
  }

  return NextResponse.json({ leaveRequest: updated });
}
