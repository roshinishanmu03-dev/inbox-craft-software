import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { executeManagerAutomation } from "@/app/api/manager/automations/route";

export async function POST(_req: Request, context: { params: Promise<{ automationId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.MANAGER] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const companyId = auth.user.companyId;
  const { automationId } = await context.params;
  const tenantDb = forTenant(companyId);

  const automation = await tenantDb.automation.findUnique({ where: { id: automationId } });
  if (!automation || automation.createdById !== auth.user.id) {
    return NextResponse.json({ error: "Automation not found." }, { status: 404 });
  }

  const mail = await executeManagerAutomation({
    companyId,
    companyName: auth.company?.name || "Company",
    managerId: auth.user.id,
    managerName: auth.user.name,
    triggerType: automation.triggerType as
      "WEEKLY_TEAM_REPORT_TO_HR" | "TEAM_REMINDER" | "RENEWAL_REMINDER",
    config: (automation.configJson as Record<string, unknown>) || {},
  });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action: "MANAGER_AUTOMATION_TRIGGERED",
    targetType: "Automation",
    targetId: automation.id,
    metadata: { mailId: mail.id },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ mail }, { status: 201 });
}
