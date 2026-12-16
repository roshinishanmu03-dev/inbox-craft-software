import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";

export async function DELETE(_req: Request, context: { params: Promise<{ entryId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const { entryId } = await context.params;
  const tenantDb = forTenant(auth.user.companyId);

  const existing = await tenantDb.suppressionEntry.findUnique({ where: { id: entryId } });
  if (!existing) {
    return NextResponse.json({ error: "Suppression entry not found." }, { status: 404 });
  }

  await tenantDb.suppressionEntry.delete({ where: { id: entryId } });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId: auth.user.companyId,
    actorId: auth.user.id,
    action: "SUPPRESSION_REMOVED_BY_HR",
    targetType: "SuppressionEntry",
    targetId: entryId,
    metadata: { email: existing.email },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ deleted: true });
}
