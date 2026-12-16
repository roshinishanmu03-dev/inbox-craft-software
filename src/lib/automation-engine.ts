import { CronExpressionParser } from "cron-parser";
import { ApprovalLevel, MailScope, MailStatus, Prisma, Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { forTenant } from "@/lib/tenant";
import { generateMailDraft } from "@/lib/ai-mail";
import { buildMailReplyToAddress } from "@/lib/reply-to";
import { enqueueMailSend } from "@/lib/jobs";
import { recordAuditLog } from "@/lib/auth";
import { hasRecipientReplied } from "@/lib/reply-tracker";
import { getPresetByKey } from "@/lib/automation-presets";
import { assertCompanyActiveAndMonthlyEmailQuota } from "@/lib/company-limits";

export interface AutomationRecipientInput {
  email: string;
  name?: string;
  company?: string;
  isImportant?: boolean;
}

export function computeNextRunAt(cronExpression?: string | null, timezone = "UTC"): Date | null {
  if (!cronExpression || !cronExpression.trim()) return null;
  try {
    const expr = CronExpressionParser.parse(cronExpression.trim(), {
      currentDate: new Date(),
      tz: timezone || "UTC",
    });
    return expr.next().toDate();
  } catch {
    return null;
  }
}

export function isValidCronExpression(cronExpression: string): boolean {
  try {
    CronExpressionParser.parse(cronExpression.trim());
    return true;
  } catch {
    return false;
  }
}

function interpolateVariables(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => vars[key] ?? "");
}

export async function resolveAutomationMailStatus(input: {
  companyId: string;
  creatorRole: Role;
  scope: MailScope;
  mailType: string;
}): Promise<{ status: MailStatus; ruleLevel: ApprovalLevel }> {
  const tenantDb = forTenant(input.companyId);
  const rules = await tenantDb.mailTypeRule.findMany({
    select: { type: true, level: true },
  });
  const ruleLevel =
    rules.find((r) => r.type.toLowerCase() === input.mailType.toLowerCase())?.level ??
    ApprovalLevel.MANAGER;

  if (input.scope === MailScope.INTERNAL) {
    return { status: MailStatus.APPROVED, ruleLevel };
  }

  // EXTERNAL mail follows strict company rules:
  // - HR-level mails created by MANAGER must go to HR (WAITING_HR)
  // - External mails created by STAFF always submit to Manager (WAITING_MANAGER; manager escalates HR-level)
  // - MANAGER-level external mails created by MANAGER or HR send directly (APPROVED)
  // - HR-level external mails created directly by HR (top HR authority) send directly (APPROVED)
  if (input.creatorRole === Role.STAFF) {
    return { status: MailStatus.WAITING_MANAGER, ruleLevel };
  }
  if (input.creatorRole === Role.MANAGER && ruleLevel === ApprovalLevel.HR) {
    return { status: MailStatus.WAITING_HR, ruleLevel };
  }

  return { status: MailStatus.APPROVED, ruleLevel };
}

export async function executeAutomationById(input: {
  automationId: string;
  companyId: string;
  triggerSource: "SCHEDULE" | "CSV_UPLOAD" | "WEBHOOK" | "EVENT" | "MANUAL";
  overrideRecipients?: AutomationRecipientInput[];
  eventContext?: Record<string, string>;
  overrideSubject?: string;
  overrideBody?: string;
  actorId?: string;
}) {
  const tenantDb = forTenant(input.companyId);
  const automation = await tenantDb.automation.findUnique({
    where: { id: input.automationId },
    include: {
      company: { include: { settings: true } },
      createdBy: { select: { id: true, name: true, email: true, role: true } },
      template: { select: { id: true, subject: true, body: true, scope: true, type: true } },
    },
  });

  if (!automation) {
    return { ok: false as const, status: 404, error: "Automation not found." };
  }

  const cfg = (automation.configJson as Record<string, unknown>) || {};
  const startedAt = new Date();

  if (!automation.isActive) {
    const reason =
      String(cfg.stoppedReason || "") || "Automation is turned off (paused or stopped).";
    const run = await tenantDb.automationRun.create({
      data: {
        companyId: input.companyId,
        automationId: automation.id,
        triggerSource: input.triggerSource,
        status: "SKIPPED",
        recipientCount: 0,
        summary: reason,
        startedAt,
        finishedAt: new Date(),
      },
    });
    return { ok: false as const, status: 409, skipped: true, error: reason, run };
  }

  const preset = getPresetByKey(automation.presetKey);
  const scope: MailScope =
    cfg.scope === "INTERNAL" || cfg.scope === "EXTERNAL"
      ? (cfg.scope as MailScope)
      : (preset?.scope ??
        automation.template?.scope ??
        (automation.triggerType === "WEEKLY_TEAM_REPORT_TO_HR" ||
        automation.triggerType === "TEAM_REMINDER"
          ? MailScope.INTERNAL
          : MailScope.EXTERNAL));

  const mailType = String(
    cfg.mailType || preset?.mailType || automation.template?.type || "follow-up",
  );

  // Build deduplicated recipients
  let recipients: AutomationRecipientInput[] = [];
  if (input.overrideRecipients && input.overrideRecipients.length > 0) {
    recipients = input.overrideRecipients;
  } else if (Array.isArray(cfg.recipients) && cfg.recipients.length > 0) {
    recipients = cfg.recipients as AutomationRecipientInput[];
  } else if (typeof cfg.recipientEmail === "string" && cfg.recipientEmail.trim()) {
    recipients = [
      {
        email: cfg.recipientEmail.trim().toLowerCase(),
        name: typeof cfg.recipientName === "string" ? cfg.recipientName : undefined,
        company: typeof cfg.recipientCompany === "string" ? cfg.recipientCompany : undefined,
      },
    ];
  } else {
    const audience = String(cfg.targetAudience || preset?.defaultTargetAudience || "");
    if (
      audience === "ALL_EMPLOYEES" ||
      audience === "MANAGERS" ||
      audience === "HR" ||
      audience === "STAFF"
    ) {
      const roleFilter =
        audience === "ALL_EMPLOYEES"
          ? undefined
          : audience === "MANAGERS"
            ? Role.MANAGER
            : audience === "HR"
              ? Role.HR
              : Role.STAFF;
      const users = await tenantDb.user.findMany({
        where: {
          status: UserStatus.ACTIVE,
          ...(roleFilter ? { role: roleFilter } : {}),
        },
        select: { email: true, name: true },
      });
      recipients = users.map((u) => ({
        email: u.email.toLowerCase(),
        name: u.name,
        company: automation.company.name,
      }));
    }
  }

  // Deduplicate recipients
  const seen = new Set<string>();
  const deduped: AutomationRecipientInput[] = [];
  for (const r of recipients) {
    const em = r.email?.trim().toLowerCase();
    if (!em || seen.has(em)) continue;
    seen.add(em);
    deduped.push({
      email: em,
      name: r.name?.trim() || undefined,
      company: r.company?.trim() || undefined,
      isImportant: Boolean(r.isImportant),
    });
  }

  if (deduped.length === 0) {
    const reason = "No recipients configured or matched for this automation run.";
    const run = await tenantDb.automationRun.create({
      data: {
        companyId: input.companyId,
        automationId: automation.id,
        triggerSource: input.triggerSource,
        status: "FAILED",
        recipientCount: 0,
        summary: reason,
        startedAt,
        finishedAt: new Date(),
      },
    });
    return { ok: false as const, status: 400, error: reason, run };
  }

  // Check stop-on-reply for follow-up automations
  if (
    automation.triggerType === "FOLLOW_UP_NO_REPLY" ||
    automation.presetKey === "STAFF_FOLLOW_UP"
  ) {
    const primaryEmail = deduped[0]!.email;
    const mailIdRef = typeof cfg.mailId === "string" ? cfg.mailId : null;
    const replyCheck = await hasRecipientReplied(input.companyId, primaryEmail, mailIdRef);
    if (replyCheck.replied) {
      const stopMsg = replyCheck.reason || `Stopped automatically: ${primaryEmail} replied.`;
      await tenantDb.automation.update({
        where: { id: automation.id },
        data: {
          isActive: false,
          configJson: {
            ...cfg,
            stoppedReason: stopMsg,
            stoppedAt: new Date().toISOString(),
          } as Prisma.InputJsonValue,
        },
      });
      const run = await tenantDb.automationRun.create({
        data: {
          companyId: input.companyId,
          automationId: automation.id,
          triggerSource: input.triggerSource,
          status: "SKIPPED",
          recipientCount: 0,
          summary: stopMsg,
          startedAt,
          finishedAt: new Date(),
        },
      });
      return { ok: false as const, status: 409, skipped: true, error: stopMsg, run };
    }
  }

  // Validate internal recipients belong to the company
  if (scope === MailScope.INTERNAL) {
    const activeMembers = await tenantDb.user.findMany({
      where: { email: { in: deduped.map((r) => r.email) }, status: UserStatus.ACTIVE },
      select: { email: true },
    });
    const memberSet = new Set(activeMembers.map((u) => u.email.toLowerCase()));
    const filtered = deduped.filter((r) => memberSet.has(r.email));
    if (filtered.length === 0) {
      const reason = "Internal automation recipients must be active company members.";
      const run = await tenantDb.automationRun.create({
        data: {
          companyId: input.companyId,
          automationId: automation.id,
          triggerSource: input.triggerSource,
          status: "FAILED",
          recipientCount: 0,
          summary: reason,
          startedAt,
          finishedAt: new Date(),
        },
      });
      return { ok: false as const, status: 400, error: reason, run };
    }
  }

  // Generate subject & body (Template, AI, or Preset)
  const quotaCheck = await assertCompanyActiveAndMonthlyEmailQuota(input.companyId, deduped.length);
  if (!quotaCheck.ok) {
    const run = await tenantDb.automationRun.create({
      data: {
        companyId: input.companyId,
        automationId: automation.id,
        triggerSource: input.triggerSource,
        status: "FAILED",
        recipientCount: 0,
        summary: quotaCheck.error,
        startedAt,
        finishedAt: new Date(),
      },
    });
    return { ok: false as const, status: quotaCheck.status, error: quotaCheck.error, run };
  }

  const firstRec = deduped[0]!;
  const vars: Record<string, string> = {
    name: input.eventContext?.name || firstRec.name || "Team",
    contact: input.eventContext?.name || firstRec.name || "Team",
    email: firstRec.email,
    company:
      input.eventContext?.company ||
      firstRec.company ||
      String(cfg.recipientCompany || automation.company.name),
    myCompany: automation.company.name,
    sender: automation.createdBy.name,
    event: input.eventContext?.event || automation.eventName || input.triggerSource,
    date: new Date().toISOString().slice(0, 10),
    purpose: String(cfg.purpose || automation.name),
    keyPoints: String(cfg.keyPoints || ""),
    tone: String(cfg.tone || "Professional"),
    ...input.eventContext,
  };

  let finalSubject = input.overrideSubject?.trim() || "";
  let finalBody = input.overrideBody?.trim() || "";
  const generationMode = String(cfg.generationMode || "TEMPLATE");

  if (!finalSubject || !finalBody) {
    if (generationMode === "AI") {
      const aiDraft = await generateMailDraft({
        companyName: automation.company.name,
        senderName: automation.createdBy.name,
        scope,
        type: mailType,
        purpose: String(cfg.purpose || automation.name),
        tone: String(cfg.tone || "Professional"),
        recipientCompany: vars.company,
        contact: vars.name,
        keyPoints: vars.keyPoints || preset?.description || automation.name,
        templateSubject: automation.template?.subject || preset?.defaultSubject,
        templateBody: automation.template?.body || preset?.defaultBody,
      });
      finalSubject = finalSubject || interpolateVariables(aiDraft.subject, vars);
      finalBody = finalBody || interpolateVariables(aiDraft.body, vars);
    } else if (automation.template) {
      finalSubject = finalSubject || interpolateVariables(automation.template.subject, vars);
      finalBody = finalBody || interpolateVariables(automation.template.body, vars);
    } else if (cfg.customSubject && cfg.customBody) {
      finalSubject = finalSubject || interpolateVariables(String(cfg.customSubject), vars);
      finalBody = finalBody || interpolateVariables(String(cfg.customBody), vars);
    } else {
      const tplSub = preset?.defaultSubject || `${automation.name} — ${vars.myCompany}`;
      const tplBody =
        preset?.defaultBody ||
        `Hello ${vars.name},\n\nThis automated update (${automation.name}) was triggered via ${input.triggerSource}.\n\nBest regards,\n${vars.sender}`;
      finalSubject = finalSubject || interpolateVariables(tplSub, vars);
      finalBody = finalBody || interpolateVariables(tplBody, vars);
    }
  }

  const { status: nextMailStatus, ruleLevel } = await resolveAutomationMailStatus({
    companyId: input.companyId,
    creatorRole: automation.createdBy.role,
    scope,
    mailType,
  });

  const tz = automation.company.settings?.timezone || "UTC";
  const nextRunAt =
    automation.triggerSource === "SCHEDULE" && automation.cronExpression
      ? computeNextRunAt(automation.cronExpression, tz)
      : automation.nextRunAt;

  const { mail, run } = await prisma.$transaction(async (tx) => {
    const created = await tx.mail.create({
      data: {
        companyId: input.companyId,
        authorId: automation.createdBy.id,
        scope,
        type: mailType,
        purpose: String(cfg.purpose || automation.name),
        tone: String(cfg.tone || "Professional"),
        recipientCompany: vars.company || null,
        contactName: vars.name || null,
        subject: finalSubject,
        body: finalBody,
        recipientCount: deduped.length,
        status: nextMailStatus,
      },
    });

    const withReplyTo = await tx.mail.update({
      where: { id: created.id },
      data: { replyToAddress: buildMailReplyToAddress(created.id) },
    });

    await tx.mailVersion.create({
      data: {
        companyId: input.companyId,
        mailId: created.id,
        versionNumber: 1,
        subject: finalSubject,
        body: finalBody,
        editedById: automation.createdBy.id,
      },
    });

    await tx.recipient.createMany({
      data: deduped.map((r) => ({
        companyId: input.companyId,
        mailId: created.id,
        email: r.email,
        name: r.name ?? null,
        company: r.company ?? null,
        isImportant: Boolean(r.isImportant),
        deliveryStatus: "PENDING",
      })),
    });

    await tx.approvalEvent.create({
      data: {
        companyId: input.companyId,
        mailId: created.id,
        actorId: input.actorId || automation.createdBy.id,
        action: `AUTOMATION_${input.triggerSource}_${nextMailStatus}`,
        note: `Automation "${automation.name}" (${input.triggerSource}, rule=${ruleLevel})`,
      },
    });

    await tx.automation.update({
      where: { id: automation.id },
      data: {
        lastRunAt: new Date(),
        ...(nextRunAt ? { nextRunAt } : {}),
      },
    });

    const runRow = await tx.automationRun.create({
      data: {
        companyId: input.companyId,
        automationId: automation.id,
        triggerSource: input.triggerSource,
        status: "SUCCESS",
        mailId: created.id,
        recipientCount: deduped.length,
        summary: `Created mail "${finalSubject}" (${nextMailStatus}) for ${deduped.length} recipient(s).`,
        startedAt,
        finishedAt: new Date(),
      },
    });

    return { mail: withReplyTo, run: runRow };
  });

  if (nextMailStatus === MailStatus.APPROVED) {
    await enqueueMailSend(mail.id, input.companyId, {
      immediate: true,
    });
  }

  const finalMail = (await prisma.mail.findUnique({ where: { id: mail.id } })) ?? mail;

  await recordAuditLog({
    companyId: input.companyId,
    actorId: input.actorId || automation.createdBy.id,
    action: "AUTOMATION_EXECUTED",
    targetType: "Automation",
    targetId: automation.id,
    metadata: {
      runId: run.id,
      mailId: finalMail.id,
      mailStatus: finalMail.status,
      triggerSource: input.triggerSource,
      recipientCount: deduped.length,
    },
  });

  return { ok: true as const, mail: finalMail, run };
}

export async function dispatchAutomationEvent(input: {
  companyId: string;
  eventName: "NEW_EMPLOYEE_ADDED" | "LEAVE_APPROVED";
  recipients: AutomationRecipientInput[];
  eventContext?: Record<string, string>;
  actorId?: string;
}) {
  const tenantDb = forTenant(input.companyId);
  const matching = await tenantDb.automation.findMany({
    where: {
      triggerSource: "EVENT",
      eventName: input.eventName,
      isActive: true,
    },
    select: { id: true },
  });

  const results = [];
  for (const auto of matching) {
    const res = await executeAutomationById({
      automationId: auto.id,
      companyId: input.companyId,
      triggerSource: "EVENT",
      overrideRecipients: input.recipients,
      eventContext: input.eventContext,
      actorId: input.actorId,
    });
    results.push({ automationId: auto.id, ...res });
  }
  return results;
}

export async function runDueScheduledAutomations(companyId?: string) {
  const now = new Date();
  const due = await prisma.automation.findMany({
    where: {
      ...(companyId ? { companyId } : {}),
      triggerSource: "SCHEDULE",
      isActive: true,
      nextRunAt: { lte: now },
    },
    select: { id: true, companyId: true },
    take: 50,
  });

  const results = [];
  for (const auto of due) {
    const res = await executeAutomationById({
      automationId: auto.id,
      companyId: auto.companyId,
      triggerSource: "SCHEDULE",
    });
    results.push({ automationId: auto.id, ...res });
  }
  return results;
}
