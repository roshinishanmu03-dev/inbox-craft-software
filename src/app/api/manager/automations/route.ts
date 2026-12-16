import { NextResponse } from "next/server";
import { z } from "zod";
import { ApprovalLevel, MailScope, MailStatus, Prisma, Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { generateMailDraft } from "@/lib/ai-mail";
import { enqueueMailSend, enqueueStaffAutomationJob, STAFF_AUTOMATION_QUEUES } from "@/lib/jobs";
import { buildMailReplyToAddress } from "@/lib/reply-to";

const managerAutoSchema = z.discriminatedUnion("triggerType", [
  z.object({
    triggerType: z.literal("WEEKLY_TEAM_REPORT_TO_HR"),
    name: z.string().trim().min(2).max(120),
    notes: z.string().trim().max(1000).optional().default(""),
    runNow: z.boolean().optional().default(true),
  }),
  z.object({
    triggerType: z.literal("TEAM_REMINDER"),
    name: z.string().trim().min(2).max(120),
    message: z.string().trim().min(2).max(2000),
    runNow: z.boolean().optional().default(true),
  }),
  z.object({
    triggerType: z.literal("RENEWAL_REMINDER"),
    name: z.string().trim().min(2).max(120),
    recipientEmail: z.string().trim().email(),
    recipientName: z.string().trim().max(120).optional().default(""),
    recipientCompany: z.string().trim().max(120).optional().default(""),
    renewalDate: z.string().trim().min(2).max(80),
    mailType: z.string().trim().min(1).max(80).default("follow-up"),
    runNow: z.boolean().optional().default(true),
  }),
]);

export async function executeManagerAutomation(input: {
  companyId: string;
  companyName: string;
  managerId: string;
  managerName: string;
  triggerType: "WEEKLY_TEAM_REPORT_TO_HR" | "TEAM_REMINDER" | "RENEWAL_REMINDER";
  config: Record<string, unknown>;
}) {
  const tenantDb = forTenant(input.companyId);

  if (input.triggerType === "WEEKLY_TEAM_REPORT_TO_HR") {
    const [hrUsers, staffUsers, mailCounts] = await Promise.all([
      tenantDb.user.findMany({
        where: { role: Role.HR, status: UserStatus.ACTIVE },
        select: { email: true, name: true },
      }),
      tenantDb.user.findMany({
        where: { role: Role.STAFF, status: UserStatus.ACTIVE },
        select: { id: true, name: true, email: true },
      }),
      tenantDb.mail.groupBy({
        by: ["authorId", "status"],
        _count: { _all: true },
      }),
    ]);

    const lines = staffUsers.map((s) => {
      const total = mailCounts
        .filter((g) => g.authorId === s.id)
        .reduce((acc, g) => acc + g._count._all, 0);
      return `- ${s.name}: ${total} mail(s)`;
    });

    const subject = `Weekly Team Mail Report — ${input.companyName}`;
    const body = `Hello HR Team,\n\nHere is the weekly team summary from ${input.managerName}:\n\n${lines.join("\n") || "- No staff mails yet"}\n\nNotes: ${String(input.config.notes || "All workflows running smoothly.")}\n\nBest regards,\n${input.managerName}`;

    const mail = await prisma.$transaction(async (tx) => {
      const m = await tx.mail.create({
        data: {
          companyId: input.companyId,
          authorId: input.managerId,
          scope: MailScope.INTERNAL,
          type: "team report",
          subject,
          body,
          recipientCount: hrUsers.length,
          status: MailStatus.APPROVED,
        },
      });
      const withReplyTo = await tx.mail.update({
        where: { id: m.id },
        data: { replyToAddress: buildMailReplyToAddress(m.id) },
      });
      await tx.mailVersion.create({
        data: {
          companyId: input.companyId,
          mailId: m.id,
          versionNumber: 1,
          subject,
          body,
          editedById: input.managerId,
        },
      });
      if (hrUsers.length > 0) {
        await tx.recipient.createMany({
          data: hrUsers.map((hr) => ({
            companyId: input.companyId,
            mailId: m.id,
            email: hr.email.toLowerCase(),
            name: hr.name,
            company: input.companyName,
            deliveryStatus: "PENDING",
          })),
        });
      }
      await tx.approvalEvent.create({
        data: {
          companyId: input.companyId,
          mailId: m.id,
          actorId: input.managerId,
          action: "MANAGER_AUTOMATION_INTERNAL_APPROVED",
        },
      });
      return withReplyTo;
    });

    if (hrUsers.length > 0) {
      await enqueueMailSend(mail.id, input.companyId, { immediate: true });
    } else {
      await prisma.mail.update({
        where: { id: mail.id },
        data: { status: MailStatus.SENT, sentAt: new Date() },
      });
    }

    return (await prisma.mail.findUnique({ where: { id: mail.id } })) ?? mail;
  }

  if (input.triggerType === "TEAM_REMINDER") {
    const staffUsers = await tenantDb.user.findMany({
      where: { role: Role.STAFF, status: UserStatus.ACTIVE },
      select: { email: true, name: true },
    });

    const subject = `Team Reminder from ${input.managerName}`;
    const body = `Hello Team,\n\n${String(input.config.message ?? "Please review your pending action items.")}\n\nBest regards,\n${input.managerName}`;

    const mail = await prisma.$transaction(async (tx) => {
      const m = await tx.mail.create({
        data: {
          companyId: input.companyId,
          authorId: input.managerId,
          scope: MailScope.INTERNAL,
          type: "team report",
          subject,
          body,
          recipientCount: staffUsers.length,
          status: MailStatus.APPROVED,
        },
      });
      const withReplyTo = await tx.mail.update({
        where: { id: m.id },
        data: { replyToAddress: buildMailReplyToAddress(m.id) },
      });
      await tx.mailVersion.create({
        data: {
          companyId: input.companyId,
          mailId: m.id,
          versionNumber: 1,
          subject,
          body,
          editedById: input.managerId,
        },
      });
      if (staffUsers.length > 0) {
        await tx.recipient.createMany({
          data: staffUsers.map((s) => ({
            companyId: input.companyId,
            mailId: m.id,
            email: s.email.toLowerCase(),
            name: s.name,
            company: input.companyName,
            deliveryStatus: "PENDING",
          })),
        });
      }
      await tx.approvalEvent.create({
        data: {
          companyId: input.companyId,
          mailId: m.id,
          actorId: input.managerId,
          action: "MANAGER_AUTOMATION_INTERNAL_APPROVED",
        },
      });
      return withReplyTo;
    });

    if (staffUsers.length > 0) {
      await enqueueMailSend(mail.id, input.companyId, { immediate: true });
    } else {
      await prisma.mail.update({
        where: { id: mail.id },
        data: { status: MailStatus.SENT, sentAt: new Date() },
      });
    }

    return (await prisma.mail.findUnique({ where: { id: mail.id } })) ?? mail;
  }

  // RENEWAL_REMINDER (EXTERNAL: MANAGER-level sends directly; HR-level escalates to WAITING_HR)
  const mailType = String(input.config.mailType ?? "follow-up");
  const rules = await tenantDb.mailTypeRule.findMany({ select: { type: true, level: true } });
  const ruleLevel =
    rules.find((r) => r.type.toLowerCase() === mailType.toLowerCase())?.level ??
    ApprovalLevel.MANAGER;

  const recipientEmail = String(input.config.recipientEmail ?? "").toLowerCase();
  const recipientName = String(input.config.recipientName ?? "");
  const recipientCompany = String(input.config.recipientCompany ?? "");
  const renewalDate = String(input.config.renewalDate ?? "");

  const draft = await generateMailDraft({
    companyName: input.companyName,
    senderName: input.managerName,
    scope: "EXTERNAL",
    type: mailType,
    purpose: `Contract renewal reminder (${renewalDate})`,
    tone: "Professional",
    recipientCompany,
    contact: recipientName,
    keyPoints: `Renewal date: ${renewalDate}`,
  });

  const nextStatus = ruleLevel === ApprovalLevel.HR ? MailStatus.WAITING_HR : MailStatus.APPROVED;

  const mail = await prisma.$transaction(async (tx) => {
    const m = await tx.mail.create({
      data: {
        companyId: input.companyId,
        authorId: input.managerId,
        scope: MailScope.EXTERNAL,
        type: mailType,
        purpose: `Renewal reminder (${renewalDate})`,
        recipientCompany: recipientCompany || null,
        contactName: recipientName || null,
        subject: draft.subject,
        body: draft.body,
        recipientCount: 1,
        status: nextStatus,
      },
    });
    const withReplyTo = await tx.mail.update({
      where: { id: m.id },
      data: { replyToAddress: buildMailReplyToAddress(m.id) },
    });
    await tx.mailVersion.create({
      data: {
        companyId: input.companyId,
        mailId: m.id,
        versionNumber: 1,
        subject: draft.subject,
        body: draft.body,
        editedById: input.managerId,
      },
    });
    await tx.recipient.create({
      data: {
        companyId: input.companyId,
        mailId: m.id,
        email: recipientEmail,
        name: recipientName || null,
        company: recipientCompany || null,
        deliveryStatus: "PENDING",
      },
    });
    await tx.approvalEvent.create({
      data: {
        companyId: input.companyId,
        mailId: m.id,
        actorId: input.managerId,
        action:
          nextStatus === MailStatus.APPROVED
            ? "MANAGER_AUTOMATION_APPROVED"
            : "MANAGER_AUTOMATION_TO_HR",
      },
    });
    return withReplyTo;
  });

  if (nextStatus === MailStatus.APPROVED) {
    await enqueueMailSend(mail.id, input.companyId);
  }

  return (await prisma.mail.findUnique({ where: { id: mail.id } })) ?? mail;
}

export async function POST(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.MANAGER] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = managerAutoSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid automation settings." },
      { status: 400 },
    );
  }

  const companyId = auth.user.companyId;
  const tenantDb = forTenant(companyId);
  const { runNow, name, triggerType, ...config } = parsed.data;

  const automation = await tenantDb.automation.create({
    data: {
      companyId,
      name,
      triggerType,
      cronExpression: triggerType === "WEEKLY_TEAM_REPORT_TO_HR" ? "0 9 * * 1" : null,
      isActive: true,
      configJson: config as Prisma.InputJsonValue,
      createdById: auth.user.id,
    },
  });

  let createdMail = null;
  if (runNow) {
    createdMail = await executeManagerAutomation({
      companyId,
      companyName: auth.company?.name || "Company",
      managerId: auth.user.id,
      managerName: auth.user.name,
      triggerType,
      config: config as Record<string, unknown>,
    });
  } else {
    const queue =
      triggerType === "WEEKLY_TEAM_REPORT_TO_HR"
        ? STAFF_AUTOMATION_QUEUES.WEEKLY_TEAM_REPORT_TO_HR
        : triggerType === "TEAM_REMINDER"
          ? STAFF_AUTOMATION_QUEUES.TEAM_REMINDER
          : STAFF_AUTOMATION_QUEUES.RENEWAL_REMINDER;
    await enqueueStaffAutomationJob(queue, {
      automationId: automation.id,
      companyId,
      managerId: auth.user.id,
    });
  }

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action: "MANAGER_AUTOMATION_CREATED",
    targetType: "Automation",
    targetId: automation.id,
    metadata: { triggerType, runNow, mailId: createdMail?.id ?? null },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ automation, mail: createdMail }, { status: 201 });
}
