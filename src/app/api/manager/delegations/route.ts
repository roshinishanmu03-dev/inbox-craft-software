import { NextResponse } from "next/server";
import { z } from "zod";
import { Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";

const delegationSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("DELEGATE"),
    toManagerId: z.string().trim().min(1, "Select a manager to delegate to."),
    reason: z.string().trim().max(300).optional(),
  }),
  z.object({
    action: z.literal("CLEAR"),
  }),
]);

export async function POST(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.MANAGER] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const companyId = auth.user.companyId;
  const body = await req.json().catch(() => null);
  const parsed = delegationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid delegation request." },
      { status: 400 },
    );
  }

  const ctx = await getRequestContext();
  const tenantDb = forTenant(companyId);

  if (parsed.data.action === "CLEAR") {
    await tenantDb.approvalDelegation.updateMany({
      where: { fromManagerId: auth.user.id, isActive: true },
      data: { isActive: false, endedAt: new Date() },
    });

    await recordAuditLog({
      companyId,
      actorId: auth.user.id,
      action: "APPROVAL_DELEGATION_ENDED",
      targetType: "ApprovalDelegation",
      ipAddress: ctx.ipAddress,
    });

    return NextResponse.json({ delegation: null });
  }

  const { toManagerId, reason } = parsed.data;
  if (toManagerId === auth.user.id) {
    return NextResponse.json({ error: "Cannot delegate approvals to yourself." }, { status: 400 });
  }

  const target = await tenantDb.user.findUnique({
    where: { id: toManagerId },
    select: { id: true, name: true, role: true, status: true },
  });

  if (!target || target.role !== Role.MANAGER || target.status !== UserStatus.ACTIVE) {
    return NextResponse.json(
      { error: "Delegate must be an active manager in your company." },
      { status: 400 },
    );
  }

  const delegation = await prisma.$transaction(async (tx) => {
    await tx.approvalDelegation.updateMany({
      where: { companyId, fromManagerId: auth.user.id, isActive: true },
      data: { isActive: false, endedAt: new Date() },
    });

    return tx.approvalDelegation.create({
      data: {
        companyId,
        fromManagerId: auth.user.id,
        toManagerId: target.id,
        reason: reason || "On leave",
        isActive: true,
      },
      include: {
        toManager: { select: { id: true, name: true, email: true } },
      },
    });
  });

  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action: "APPROVAL_DELEGATED",
    targetType: "ApprovalDelegation",
    targetId: delegation.id,
    metadata: { toManagerId: target.id, reason: delegation.reason },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ delegation }, { status: 201 });
}
