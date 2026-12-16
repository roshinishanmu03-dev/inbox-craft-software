import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma, Role } from "@prisma/client";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import {
  createAutomationMailForApproval,
  type StaffAutomationTriggerType,
} from "@/lib/staff-automations";

const triggerSchema = z.object({
  stage: z.enum(["friendly", "firm", "final"]).optional(),
});

export async function POST(req: Request, context: { params: Promise<{ automationId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.STAFF] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const companyId = auth.user.companyId;
  const { automationId } = await context.params;
  const tenantDb = forTenant(companyId);

  const automation = await tenantDb.automation.findUnique({
    where: { id: automationId },
  });

  if (!automation || automation.createdById !== auth.user.id) {
    return NextResponse.json({ error: "Automation not found." }, { status: 404 });
  }

  const rawConfig = (automation.configJson as Record<string, unknown>) || {};
  if (!automation.isActive) {
    return NextResponse.json(
      {
        error:
          String(rawConfig.stoppedReason || "") ||
          "Follow-up automation has stopped because this recipient has replied.",
        stopped: true,
        automation,
      },
      { status: 409 },
    );
  }

  const body = await req.json().catch(() => ({}));
  const parsed = triggerSchema.safeParse(body);
  const config = {
    ...rawConfig,
    ...(parsed.success && parsed.data.stage ? { stage: parsed.data.stage } : {}),
  };

  if (parsed.success && parsed.data.stage) {
    await tenantDb.automation.update({
      where: { id: automation.id },
      data: { configJson: config as Prisma.InputJsonValue },
    });
  }

  const mail = await createAutomationMailForApproval({
    companyId,
    companyName: auth.company?.name || "Company",
    userId: auth.user.id,
    userName: auth.user.name,
    automationId: automation.id,
    triggerType: automation.triggerType as StaffAutomationTriggerType,
    config,
  });

  if (!mail) {
    const refreshed = await tenantDb.automation.findUnique({ where: { id: automation.id } });
    const reason =
      String((refreshed?.configJson as Record<string, unknown> | undefined)?.stoppedReason || "") ||
      "Follow-up automation stopped because recipient has already replied.";
    return NextResponse.json(
      { error: reason, stopped: true, automation: refreshed },
      { status: 409 },
    );
  }

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action: "STAFF_AUTOMATION_TRIGGERED",
    targetType: "Automation",
    targetId: automation.id,
    metadata: { mailId: mail.id, status: mail.status },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ mail }, { status: 201 });
}
