import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";

export async function POST(_req: Request, context: { params: Promise<{ alertId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.MANAGER] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const { alertId } = await context.params;
  const tenantDb = forTenant(auth.user.companyId);

  const existing = await tenantDb.managerAlert.findUnique({ where: { id: alertId } });
  if (!existing) {
    return NextResponse.json({ error: "Alert not found." }, { status: 404 });
  }

  const alert = await tenantDb.managerAlert.update({
    where: { id: alertId },
    data: { isRead: true, readAt: new Date() },
  });

  return NextResponse.json({ alert });
}
