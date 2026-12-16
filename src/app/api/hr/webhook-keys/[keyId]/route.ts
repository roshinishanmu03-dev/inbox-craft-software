import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";

export async function PATCH(req: Request, context: { params: Promise<{ keyId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const { keyId } = await context.params;
  const tenantDb = forTenant(auth.user.companyId);
  const existing = await tenantDb.companyWebhookKey.findUnique({ where: { id: keyId } });
  if (!existing) {
    return NextResponse.json({ error: "Webhook key not found." }, { status: 404 });
  }

  const body = (await req.json().catch(() => ({}))) as { isActive?: boolean };
  const updated = await tenantDb.companyWebhookKey.update({
    where: { id: keyId },
    data: { isActive: body.isActive ?? !existing.isActive },
    select: {
      id: true,
      name: true,
      keyPrefix: true,
      isActive: true,
      lastUsedAt: true,
      createdAt: true,
    },
  });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId: auth.user.companyId,
    actorId: auth.user.id,
    action: updated.isActive ? "WEBHOOK_API_KEY_ENABLED" : "WEBHOOK_API_KEY_REVOKED",
    targetType: "CompanyWebhookKey",
    targetId: keyId,
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ key: updated });
}
