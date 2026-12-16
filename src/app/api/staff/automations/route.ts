import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma, Role } from "@prisma/client";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { enqueueStaffAutomationJob, STAFF_AUTOMATION_QUEUES } from "@/lib/jobs";
import {
  createAutomationMailForApproval,
  type StaffAutomationTriggerType,
} from "@/lib/staff-automations";
import { hasRecipientReplied } from "@/lib/reply-tracker";

const createAutomationSchema = z.discriminatedUnion("triggerType", [
  z.object({
    triggerType: z.literal("FOLLOW_UP_NO_REPLY"),
    name: z.string().trim().min(2).max(120),
    daysAfter: z.number().int().min(1).max(60),
    recipientEmail: z.string().trim().email(),
    recipientName: z.string().trim().max(120).optional().default(""),
    recipientCompany: z.string().trim().max(120).optional().default(""),
    subjectHint: z.string().trim().min(2).max(200),
    mailId: z.string().trim().optional(),
    runNow: z.boolean().optional().default(true),
  }),
  z.object({
    triggerType: z.literal("INVOICE_REMINDER_SERIES"),
    name: z.string().trim().min(2).max(120),
    stage: z.enum(["friendly", "firm", "final"]).default("friendly"),
    invoiceNumber: z.string().trim().min(1).max(80),
    amount: z.string().trim().min(1).max(60),
    recipientEmail: z.string().trim().email(),
    recipientName: z.string().trim().max(120).optional().default(""),
    recipientCompany: z.string().trim().max(120).optional().default(""),
    runNow: z.boolean().optional().default(true),
  }),
  z.object({
    triggerType: z.literal("MEETING_REMINDER"),
    name: z.string().trim().min(2).max(120),
    meetingTitle: z.string().trim().min(2).max(160),
    meetingTime: z.string().trim().min(2).max(120),
    recipientEmail: z.string().trim().email(),
    recipientName: z.string().trim().max(120).optional().default(""),
    recipientCompany: z.string().trim().max(120).optional().default(""),
    runNow: z.boolean().optional().default(true),
  }),
]);

export async function GET() {
  const guard = await requireApiAuth({ roles: [Role.STAFF] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const tenantDb = forTenant(auth.user.companyId);
  const automations = await tenantDb.automation.findMany({
    where: { createdById: auth.user.id },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json({ automations });
}

export async function POST(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.STAFF] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = createAutomationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid automation settings." },
      { status: 400 },
    );
  }

  const companyId = auth.user.companyId;
  const tenantDb = forTenant(companyId);
  const { runNow, name, triggerType, ...configFields } = parsed.data;

  let initialActive = true;
  let finalConfig: Record<string, unknown> = configFields as Record<string, unknown>;
  let stoppedReason: string | null = null;

  if (triggerType === "FOLLOW_UP_NO_REPLY") {
    const replyCheck = await hasRecipientReplied(
      companyId,
      parsed.data.recipientEmail,
      parsed.data.mailId || null,
    );
    if (replyCheck.replied) {
      initialActive = false;
      stoppedReason =
        replyCheck.reason ||
        `Stopped automatically: ${parsed.data.recipientEmail.toLowerCase()} has already replied.`;
      finalConfig = {
        ...finalConfig,
        stoppedReason,
        stoppedAt: new Date().toISOString(),
      };
    }
  }

  const automation = await tenantDb.automation.create({
    data: {
      companyId,
      name,
      triggerType,
      isActive: initialActive,
      configJson: finalConfig as Prisma.InputJsonValue,
      createdById: auth.user.id,
    },
  });

  let createdMail = null;
  if (initialActive && runNow) {
    createdMail = await createAutomationMailForApproval({
      companyId,
      companyName: auth.company?.name || "Company",
      userId: auth.user.id,
      userName: auth.user.name,
      automationId: automation.id,
      triggerType: triggerType as StaffAutomationTriggerType,
      config: finalConfig,
    });
  } else if (initialActive) {
    const queue =
      triggerType === "FOLLOW_UP_NO_REPLY"
        ? STAFF_AUTOMATION_QUEUES.FOLLOW_UP_NO_REPLY
        : triggerType === "INVOICE_REMINDER_SERIES"
          ? STAFF_AUTOMATION_QUEUES.INVOICE_REMINDER_SERIES
          : STAFF_AUTOMATION_QUEUES.MEETING_REMINDER;

    const delaySeconds =
      triggerType === "FOLLOW_UP_NO_REPLY"
        ? Number((configFields as { daysAfter: number }).daysAfter) * 86400
        : 60;

    await enqueueStaffAutomationJob(
      queue,
      { automationId: automation.id, companyId, userId: auth.user.id },
      { startAfterSeconds: delaySeconds },
    );
  }

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action: "STAFF_AUTOMATION_CREATED",
    targetType: "Automation",
    targetId: automation.id,
    metadata: {
      triggerType,
      runNow,
      isActive: initialActive,
      stoppedReason,
      generatedMailId: createdMail?.id ?? null,
    },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json(
    { automation, mail: createdMail, stopped: !initialActive, stoppedReason },
    { status: 201 },
  );
}
