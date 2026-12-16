import { Prisma, ReplyOutcome, Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { forTenant } from "@/lib/tenant";
import { recordAuditLog } from "@/lib/auth";
import { sendSystemEmail } from "@/lib/mailer";
import { classifyMailReply } from "@/lib/ai-reply";
import { extractEmailAddress, parseMailIdFromReplyTo, parseSenderIdentity } from "@/lib/reply-to";

export interface InboundReplyInput {
  toAddresses: string[];
  from: string;
  subject: string;
  body: string;
  externalMessageId?: string | null;
  receivedAt?: Date;
}

export async function matchMailByReplyToAddresses(toAddresses: string[]) {
  const normalized = toAddresses
    .map((addr) => extractEmailAddress(addr))
    .filter((addr) => addr.includes("@"));

  if (normalized.length === 0) return null;

  const exactMail = await prisma.mail.findFirst({
    where: {
      replyToAddress: { in: normalized, mode: "insensitive" },
    },
    include: {
      company: { select: { id: true, name: true } },
      author: { select: { id: true, name: true, email: true } },
    },
  });
  if (exactMail) {
    return { mail: exactMail, matchedAddress: exactMail.replyToAddress || normalized[0]! };
  }

  for (const addr of normalized) {
    const parsedId = parseMailIdFromReplyTo(addr);
    if (!parsedId) continue;

    const mail = await prisma.mail.findUnique({
      where: { id: parsedId },
      include: {
        company: { select: { id: true, name: true } },
        author: { select: { id: true, name: true, email: true } },
      },
    });
    if (mail) {
      return { mail, matchedAddress: addr };
    }
  }

  return null;
}

export async function hasRecipientReplied(
  companyId: string,
  recipientEmail: string,
  mailId?: string | null,
): Promise<{ replied: boolean; reason?: string }> {
  const normalizedEmail = recipientEmail.trim().toLowerCase();
  if (!normalizedEmail) return { replied: false };

  const tenantDb = forTenant(companyId);

  const [existingReply, existingRecipient] = await Promise.all([
    tenantDb.mailReply.findFirst({
      where: {
        senderEmail: normalizedEmail,
        ...(mailId ? { mailId } : {}),
      },
      orderBy: { receivedAt: "desc" },
      select: { id: true, classification: true, receivedAt: true },
    }),
    tenantDb.recipient.findFirst({
      where: {
        email: normalizedEmail,
        hasReplied: true,
        ...(mailId ? { mailId } : {}),
      },
      select: { id: true, replyOutcome: true, lastRepliedAt: true },
    }),
  ]);

  if (existingReply) {
    return {
      replied: true,
      reason: `Recipient ${normalizedEmail} replied (${existingReply.classification}) on ${existingReply.receivedAt.toISOString()}.`,
    };
  }

  if (existingRecipient) {
    return {
      replied: true,
      reason: `Recipient ${normalizedEmail} already replied (${existingRecipient.replyOutcome}).`,
    };
  }

  return { replied: false };
}

export async function stopFollowUpAutomationsForRecipient(input: {
  companyId: string;
  recipientEmail: string;
  mailId: string;
  replyId: string;
  classification: ReplyOutcome;
}): Promise<number> {
  const tenantDb = forTenant(input.companyId);
  const emailLower = input.recipientEmail.trim().toLowerCase();

  const activeFollowUps = await tenantDb.automation.findMany({
    where: {
      triggerType: "FOLLOW_UP_NO_REPLY",
      isActive: true,
    },
  });

  const nowIso = new Date().toISOString();
  let stoppedCount = 0;

  for (const auto of activeFollowUps) {
    const cfg = (auto.configJson as Record<string, unknown>) || {};
    const cfgEmail = String(cfg.recipientEmail ?? "")
      .trim()
      .toLowerCase();
    const cfgMailId =
      typeof cfg.mailId === "string" && cfg.mailId.trim() ? cfg.mailId.trim() : null;

    if (cfgEmail !== emailLower) continue;
    if (cfgMailId && cfgMailId !== input.mailId) continue;

    await tenantDb.automation.update({
      where: { id: auto.id },
      data: {
        isActive: false,
        configJson: {
          ...cfg,
          stoppedReason: `Stopped automatically: recipient ${emailLower} replied (${input.classification}).`,
          stoppedAt: nowIso,
          stoppedByReplyId: input.replyId,
        } as Prisma.InputJsonValue,
      },
    });
    stoppedCount++;
  }

  if (stoppedCount > 0) {
    await recordAuditLog({
      companyId: input.companyId,
      actorId: null,
      action: "FOLLOW_UP_AUTOMATION_STOPPED_ON_REPLY",
      targetType: "MailReply",
      targetId: input.replyId,
      metadata: {
        email: emailLower,
        mailId: input.mailId,
        stoppedCount,
        classification: input.classification,
      },
    });
  }

  return stoppedCount;
}

export async function processInboundReply(input: InboundReplyInput) {
  if (input.externalMessageId) {
    const existing = await prisma.mailReply.findUnique({
      where: { externalMessageId: input.externalMessageId },
    });
    if (existing) {
      return {
        matched: true as const,
        duplicate: true,
        reply: existing,
        stoppedAutomations: 0,
        alertCreated: false,
      };
    }
  }

  const matchedMail = await matchMailByReplyToAddresses(input.toAddresses);
  if (!matchedMail) {
    return {
      matched: false as const,
      reason: "No mail matched inbound reply-to address.",
    };
  }

  const { mail, matchedAddress } = matchedMail;
  const companyId = mail.companyId;
  const tenantDb = forTenant(companyId);
  const sender = parseSenderIdentity(input.from);
  const now = input.receivedAt ?? new Date();

  const matchedRecipient = await tenantDb.recipient.findFirst({
    where: {
      mailId: mail.id,
      email: sender.email,
    },
    select: {
      id: true,
      email: true,
      name: true,
      company: true,
      isImportant: true,
    },
  });

  const aiResult = await classifyMailReply({
    mailSubject: mail.subject,
    mailBody: mail.body,
    mailType: mail.type,
    recipientCompany: matchedRecipient?.company ?? mail.recipientCompany,
    senderEmail: sender.email,
    senderName: sender.name ?? matchedRecipient?.name,
    replySubject: input.subject || `Re: ${mail.subject}`,
    replyBody: input.body,
  });

  const classificationEnum = aiResult.classification as ReplyOutcome;

  const reply = await prisma.$transaction(async (tx) => {
    const created = await tx.mailReply.create({
      data: {
        companyId,
        mailId: mail.id,
        recipientId: matchedRecipient?.id ?? null,
        senderEmail: sender.email,
        senderName: sender.name ?? matchedRecipient?.name ?? null,
        toAddress: matchedAddress,
        subject: input.subject.trim() || `Re: ${mail.subject}`,
        body: input.body.trim(),
        externalMessageId: input.externalMessageId || null,
        classification: classificationEnum,
        aiClassification: classificationEnum,
        classificationReason: aiResult.reason,
        classificationSource: aiResult.source,
        isAngry: aiResult.isAngry,
        receivedAt: now,
      },
    });

    if (matchedRecipient) {
      await tx.recipient.update({
        where: { id: matchedRecipient.id },
        data: {
          hasReplied: true,
          lastRepliedAt: now,
          replyOutcome: classificationEnum,
        },
      });
    }

    await tx.approvalEvent.create({
      data: {
        companyId,
        mailId: mail.id,
        actorId: mail.authorId,
        action: `INBOUND_REPLY_${aiResult.classification}`,
        note: `Reply from ${sender.email}: ${aiResult.classification} — ${aiResult.reason}`,
      },
    });

    return created;
  });

  const stoppedAutomations = await stopFollowUpAutomationsForRecipient({
    companyId,
    recipientEmail: sender.email,
    mailId: mail.id,
    replyId: reply.id,
    classification: classificationEnum,
  });

  let alertCreated = false;
  const shouldAlertManager =
    (matchedRecipient?.isImportant && classificationEnum === ReplyOutcome.REJECTED) ||
    aiResult.isAngry;

  if (shouldAlertManager) {
    const alertType =
      matchedRecipient?.isImportant && aiResult.isAngry
        ? "IMPORTANT_CUSTOMER_ANGRY_REPLY"
        : matchedRecipient?.isImportant
          ? "IMPORTANT_CUSTOMER_REJECTED"
          : "ANGRY_CUSTOMER_REPLY";

    const who = matchedRecipient?.isImportant
      ? `Important customer ${sender.name ? `${sender.name} (${sender.email})` : sender.email}`
      : sender.name
        ? `${sender.name} (${sender.email})`
        : sender.email;

    const alertMessage = `${who} ${aiResult.isAngry ? "sent an angry reply" : "rejected"} on "${mail.subject}". Reason: ${aiResult.reason}`;

    await tenantDb.managerAlert.create({
      data: {
        companyId,
        mailId: mail.id,
        replyId: reply.id,
        recipientId: matchedRecipient?.id ?? null,
        alertType,
        message: alertMessage,
      },
    });
    alertCreated = true;

    const managers = await tenantDb.user.findMany({
      where: { role: Role.MANAGER, status: UserStatus.ACTIVE },
      select: { email: true, name: true },
    });

    for (const mgr of managers) {
      await sendSystemEmail({
        to: mgr.email,
        subject: `Manager alert: ${alertType.replace(/_/g, " ").toLowerCase()} (${sender.email})`,
        text: `Hello ${mgr.name},\n\n${alertMessage}\n\nOpen the mail page to review the reply thread and override the classification if needed.`,
        metadata: {
          kind: "CUSTOMER_REPLY_ALERT",
          alertType,
          mailId: mail.id,
          replyId: reply.id,
          senderEmail: sender.email,
        },
      }).catch(() => undefined);
    }

    await recordAuditLog({
      companyId,
      actorId: null,
      action: "MANAGER_CUSTOMER_REPLY_ALERT",
      targetType: "MailReply",
      targetId: reply.id,
      metadata: {
        alertType,
        mailId: mail.id,
        senderEmail: sender.email,
        isImportant: Boolean(matchedRecipient?.isImportant),
        isAngry: aiResult.isAngry,
      },
    });
  }

  await recordAuditLog({
    companyId,
    actorId: null,
    action: "MAIL_REPLY_RECEIVED",
    targetType: "MailReply",
    targetId: reply.id,
    metadata: {
      mailId: mail.id,
      recipientId: matchedRecipient?.id ?? null,
      classification: classificationEnum,
      source: aiResult.source,
      isAngry: aiResult.isAngry,
      stoppedAutomations,
    },
  });

  return {
    matched: true as const,
    duplicate: false,
    reply,
    matchedRecipient,
    stoppedAutomations,
    alertCreated,
  };
}
