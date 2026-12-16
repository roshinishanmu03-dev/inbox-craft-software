import { NextResponse } from "next/server";
import { z } from "zod";
import { Role } from "@prisma/client";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";

const patchShareSchema = z.object({
  shareWithManager: z.boolean().optional(),
  shareWithStaff: z.boolean().optional(),
  isRevoked: z.boolean().optional(),
});

export async function PATCH(req: Request, context: { params: Promise<{ shareId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const { shareId } = await context.params;
  const tenantDb = forTenant(auth.user.companyId);

  const existing = await tenantDb.reportShare.findUnique({ where: { id: shareId } });
  if (!existing) {
    return NextResponse.json({ error: "Report share not found." }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  const parsed = patchShareSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid share update." },
      { status: 400 },
    );
  }

  const nextData: Record<string, unknown> = {};
  if (parsed.data.shareWithManager !== undefined) {
    nextData.shareWithManager = parsed.data.shareWithManager;
  }
  if (parsed.data.shareWithStaff !== undefined) {
    nextData.shareWithStaff = parsed.data.shareWithStaff;
  }
  if (parsed.data.isRevoked !== undefined) {
    nextData.isRevoked = parsed.data.isRevoked;
    nextData.revokedAt = parsed.data.isRevoked ? new Date() : null;
    nextData.revokedById = parsed.data.isRevoked ? auth.user.id : null;
  }

  const updated = await tenantDb.reportShare.update({
    where: { id: shareId },
    data: nextData,
    include: {
      createdBy: { select: { name: true, email: true } },
    },
  });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId: auth.user.companyId,
    actorId: auth.user.id,
    action: parsed.data.isRevoked ? "REPORT_SHARE_REVOKED" : "REPORT_SHARE_UPDATED",
    targetType: "ReportShare",
    targetId: shareId,
    metadata: nextData,
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({
    share: {
      ...updated,
      reportDate: updated.reportDate.toISOString().slice(0, 10),
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
      revokedAt: updated.revokedAt ? updated.revokedAt.toISOString() : null,
      expiresAt: updated.expiresAt ? updated.expiresAt.toISOString() : null,
    },
  });
}
