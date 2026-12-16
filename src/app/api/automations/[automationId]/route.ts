import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma, Role } from "@prisma/client";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { computeNextRunAt, isValidCronExpression } from "@/lib/automation-engine";

const patchAutomationSchema = z.object({
  isActive: z.boolean().optional(),
  cronExpression: z.string().trim().max(80).optional(),
});

async function verifyAutomationAccess(
  automationId: string,
  auth: { user: { id: string; role: Role; companyId: string | null } },
) {
  if (!auth.user.companyId) {
    return { ok: false as const, status: 403, error: "Forbidden: missing company scope." };
  }
  const tenantDb = forTenant(auth.user.companyId);
  const existing = await tenantDb.automation.findUnique({ where: { id: automationId } });
  if (!existing) {
    return { ok: false as const, status: 404, error: "Automation not found." };
  }
  if (auth.user.role === Role.STAFF && existing.createdById !== auth.user.id) {
    return {
      ok: false as const,
      status: 403,
      error: "Forbidden: staff can only manage their own automations.",
    };
  }
  if (auth.user.role === Role.MANAGER && existing.roleScope === Role.HR) {
    return {
      ok: false as const,
      status: 403,
      error: "Forbidden: managers cannot modify HR automations.",
    };
  }
  return { ok: true as const, existing, tenantDb, companyId: auth.user.companyId };
}

export async function PATCH(req: Request, context: { params: Promise<{ automationId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.STAFF, Role.MANAGER, Role.HR] });
  if (!guard.ok) return guard.response;

  const { automationId } = await context.params;
  const access = await verifyAutomationAccess(automationId, guard.auth);
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  const body = await req.json().catch(() => null);
  const parsed = patchAutomationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid automation update." }, { status: 400 });
  }

  const updateData: Prisma.AutomationUpdateInput = {};
  if (parsed.data.cronExpression !== undefined) {
    if (!isValidCronExpression(parsed.data.cronExpression)) {
      return NextResponse.json({ error: "Invalid cron expression." }, { status: 400 });
    }
    updateData.cronExpression = parsed.data.cronExpression;
  }

  const nextCron = parsed.data.cronExpression ?? access.existing.cronExpression;
  const nextActive = parsed.data.isActive ?? access.existing.isActive;

  if (parsed.data.isActive !== undefined) {
    updateData.isActive = parsed.data.isActive;
    if (parsed.data.isActive) {
      const rest = { ...((access.existing.configJson as Record<string, unknown>) || {}) };
      delete rest.stoppedReason;
      delete rest.stoppedAt;
      updateData.configJson = rest as Prisma.InputJsonValue;
    }
  }

  if (access.existing.triggerSource === "SCHEDULE" && nextCron) {
    const settings = await access.tenantDb.companySettings.findFirst({
      select: { timezone: true },
    });
    updateData.nextRunAt = nextActive
      ? computeNextRunAt(nextCron, settings?.timezone || "UTC")
      : null;
  }

  const updated = await access.tenantDb.automation.update({
    where: { id: automationId },
    data: updateData,
    include: {
      createdBy: { select: { id: true, name: true, role: true } },
      template: { select: { id: true, name: true } },
      runs: { orderBy: { createdAt: "desc" }, take: 10 },
    },
  });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId: access.companyId,
    actorId: guard.auth.user.id,
    action: "AUTOMATION_UPDATED",
    targetType: "Automation",
    targetId: automationId,
    metadata: { isActive: updated.isActive, cronExpression: updated.cronExpression },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ automation: updated });
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ automationId: string }> },
) {
  const guard = await requireApiAuth({ roles: [Role.STAFF, Role.MANAGER, Role.HR] });
  if (!guard.ok) return guard.response;

  const { automationId } = await context.params;
  const access = await verifyAutomationAccess(automationId, guard.auth);
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  await access.tenantDb.automation.delete({ where: { id: automationId } });
  return NextResponse.json({ deleted: true });
}
