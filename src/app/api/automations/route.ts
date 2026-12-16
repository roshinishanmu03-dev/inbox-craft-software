import { NextResponse } from "next/server";
import { z } from "zod";
import { MailScope, Prisma, Role } from "@prisma/client";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { getPresetByKey } from "@/lib/automation-presets";
import {
  computeNextRunAt,
  executeAutomationById,
  isValidCronExpression,
} from "@/lib/automation-engine";
import { STAFF_AUTOMATION_QUEUES, enqueueStaffAutomationJob } from "@/lib/jobs";

const recipientSchema = z.object({
  email: z.string().trim().email(),
  name: z.string().trim().max(120).optional(),
  company: z.string().trim().max(120).optional(),
  isImportant: z.boolean().optional(),
});

const createUniversalAutomationSchema = z.object({
  name: z.string().trim().min(2).max(120),
  presetKey: z.string().trim().max(80).optional(),
  triggerSource: z.enum(["SCHEDULE", "CSV_UPLOAD", "WEBHOOK", "EVENT", "MANUAL"]),
  triggerType: z.string().trim().min(2).max(80).optional(),
  cronExpression: z.string().trim().max(80).optional().nullable(),
  eventName: z.enum(["NEW_EMPLOYEE_ADDED", "LEAVE_APPROVED"]).optional().nullable(),
  scope: z.enum(["INTERNAL", "EXTERNAL"]).default("EXTERNAL"),
  mailType: z.string().trim().min(1).max(80).default("follow-up"),
  generationMode: z.enum(["TEMPLATE", "AI"]).default("TEMPLATE"),
  templateId: z.string().trim().optional().nullable(),
  targetAudience: z
    .enum(["ALL_EMPLOYEES", "MANAGERS", "HR", "STAFF", "CUSTOM_RECIPIENTS"])
    .default("CUSTOM_RECIPIENTS"),
  recipients: z.array(recipientSchema).max(5000).optional(),
  purpose: z.string().trim().max(300).optional(),
  tone: z.string().trim().max(60).optional(),
  keyPoints: z.string().trim().max(3000).optional(),
  customSubject: z.string().trim().max(250).optional(),
  customBody: z.string().trim().max(20000).optional(),
  runNow: z.boolean().optional().default(false),
});

export async function GET() {
  const guard = await requireApiAuth({ roles: [Role.STAFF, Role.MANAGER, Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const tenantDb = forTenant(auth.user.companyId);
  const where =
    auth.user.role === Role.STAFF
      ? { createdById: auth.user.id }
      : auth.user.role === Role.MANAGER
        ? { OR: [{ createdById: auth.user.id }, { roleScope: Role.STAFF }] }
        : {};

  const automations = await tenantDb.automation.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      createdBy: { select: { id: true, name: true, role: true } },
      template: { select: { id: true, name: true } },
      runs: {
        orderBy: { createdAt: "desc" },
        take: 10,
      },
    },
  });

  return NextResponse.json({
    automations: automations.map((a) => ({
      ...a,
      nextRunAt: a.nextRunAt ? a.nextRunAt.toISOString() : null,
      lastRunAt: a.lastRunAt ? a.lastRunAt.toISOString() : null,
      createdAt: a.createdAt.toISOString(),
      updatedAt: a.updatedAt.toISOString(),
      runs: a.runs.map((r) => ({
        ...r,
        startedAt: r.startedAt.toISOString(),
        finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
      })),
    })),
  });
}

export async function POST(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.STAFF, Role.MANAGER, Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = createUniversalAutomationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid automation settings." },
      { status: 400 },
    );
  }

  const d = parsed.data;
  const companyId = auth.user.companyId;
  const tenantDb = forTenant(companyId);

  const preset = getPresetByKey(d.presetKey);
  if (preset && auth.user.role === Role.STAFF && preset.roleScope !== Role.STAFF) {
    return NextResponse.json(
      { error: "Forbidden: staff cannot create HR or manager preset automations." },
      { status: 403 },
    );
  }
  if (preset && auth.user.role === Role.MANAGER && preset.roleScope === Role.HR) {
    return NextResponse.json(
      { error: "Forbidden: managers cannot create HR-only preset automations." },
      { status: 403 },
    );
  }

  let cronExpr = d.cronExpression?.trim() || null;
  if (d.triggerSource === "SCHEDULE") {
    cronExpr = cronExpr || preset?.defaultCron || "0 9 * * *";
    if (!isValidCronExpression(cronExpr)) {
      return NextResponse.json(
        { error: "Invalid cron expression for scheduled automation." },
        { status: 400 },
      );
    }
  }

  if (d.triggerSource === "EVENT" && !d.eventName) {
    return NextResponse.json(
      { error: "Select an event trigger (e.g., NEW_EMPLOYEE_ADDED or LEAVE_APPROVED)." },
      { status: 400 },
    );
  }

  if (d.templateId) {
    const tpl = await tenantDb.template.findUnique({ where: { id: d.templateId } });
    if (!tpl) {
      return NextResponse.json({ error: "Selected template not found." }, { status: 404 });
    }
  }

  const settings = await tenantDb.companySettings.findFirst({ select: { timezone: true } });
  const nextRunAt =
    d.triggerSource === "SCHEDULE" ? computeNextRunAt(cronExpr, settings?.timezone || "UTC") : null;

  const configJson = {
    scope: (d.scope as MailScope) || preset?.scope || MailScope.EXTERNAL,
    mailType: d.mailType || preset?.mailType || "follow-up",
    generationMode: d.generationMode,
    targetAudience: d.targetAudience,
    recipients: d.recipients ?? [],
    purpose: d.purpose || d.name,
    tone: d.tone || "Professional",
    keyPoints: d.keyPoints || "",
    customSubject: d.customSubject || preset?.defaultSubject || "",
    customBody: d.customBody || preset?.defaultBody || "",
  };

  const automation = await tenantDb.automation.create({
    data: {
      companyId,
      roleScope: auth.user.role,
      name: d.name,
      presetKey: d.presetKey || null,
      triggerType: d.triggerType || d.presetKey || d.triggerSource,
      triggerSource: d.triggerSource,
      eventName: d.triggerSource === "EVENT" ? d.eventName : null,
      cronExpression: cronExpr,
      templateId: d.templateId || null,
      isActive: true,
      nextRunAt,
      configJson: configJson as Prisma.InputJsonValue,
      createdById: auth.user.id,
    },
  });

  if (d.triggerSource === "SCHEDULE" && nextRunAt) {
    const delaySeconds = Math.max(1, Math.floor((nextRunAt.getTime() - Date.now()) / 1000));
    await enqueueStaffAutomationJob(
      STAFF_AUTOMATION_QUEUES.UNIVERSAL_SCHEDULED,
      { automationId: automation.id, companyId },
      { startAfterSeconds: delaySeconds },
    ).catch(() => undefined);
  }

  let runResult: Awaited<ReturnType<typeof executeAutomationById>> | null = null;
  if (d.runNow || d.triggerSource === "CSV_UPLOAD") {
    runResult = await executeAutomationById({
      automationId: automation.id,
      companyId,
      triggerSource: d.triggerSource,
      actorId: auth.user.id,
    });
  }

  const refreshed = await tenantDb.automation.findUnique({
    where: { id: automation.id },
    include: {
      createdBy: { select: { id: true, name: true, role: true } },
      template: { select: { id: true, name: true } },
      runs: { orderBy: { createdAt: "desc" }, take: 10 },
    },
  });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action: "UNIVERSAL_AUTOMATION_CREATED",
    targetType: "Automation",
    targetId: automation.id,
    metadata: {
      roleScope: auth.user.role,
      triggerSource: d.triggerSource,
      presetKey: d.presetKey || null,
      runImmediately: Boolean(runResult),
    },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json(
    {
      automation: refreshed,
      mail: runResult && runResult.ok ? runResult.mail : null,
      run: runResult && "run" in runResult ? runResult.run : null,
    },
    { status: 201 },
  );
}
