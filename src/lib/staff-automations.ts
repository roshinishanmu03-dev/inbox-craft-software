import { MailScope, MailStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { generateMailDraft } from "@/lib/ai-mail";
import { buildMailReplyToAddress } from "@/lib/reply-to";
import { hasRecipientReplied } from "@/lib/reply-tracker";

export type StaffAutomationTriggerType =
  "FOLLOW_UP_NO_REPLY" | "INVOICE_REMINDER_SERIES" | "MEETING_REMINDER";

export async function createAutomationMailForApproval(input: {
  companyId: string;
  companyName: string;
  userId: string;
  userName: string;
  automationId: string;
  triggerType: StaffAutomationTriggerType;
  config: Record<string, unknown>;
}) {
  const recipientEmail = String(input.config.recipientEmail ?? "")
    .trim()
    .toLowerCase();
  const recipientName = String(input.config.recipientName ?? "");
  const recipientCompany = String(input.config.recipientCompany ?? "");

  if (input.triggerType === "FOLLOW_UP_NO_REPLY") {
    const mailIdRef =
      typeof input.config.mailId === "string" && input.config.mailId.trim()
        ? input.config.mailId.trim()
        : null;
    const replyCheck = await hasRecipientReplied(input.companyId, recipientEmail, mailIdRef);
    if (replyCheck.replied) {
      await prisma.automation.updateMany({
        where: { id: input.automationId, companyId: input.companyId, isActive: true },
        data: {
          isActive: false,
          configJson: {
            ...input.config,
            stoppedReason: replyCheck.reason || `Stopped: ${recipientEmail} has already replied.`,
            stoppedAt: new Date().toISOString(),
          } as Prisma.InputJsonValue,
        },
      });
      return null;
    }
  }

  let mailType = "follow-up";
  let purpose = "";
  let tone = "Professional";
  let keyPoints = "";

  if (input.triggerType === "FOLLOW_UP_NO_REPLY") {
    mailType = "follow-up";
    const days = Number(input.config.daysAfter ?? 3);
    purpose = `Follow up after ${days} day(s) with no reply: ${String(input.config.subjectHint ?? "")}`;
    tone = "Warm";
    keyPoints = `Checking back in after ${days} day(s) since our previous message about ${String(input.config.subjectHint ?? "")}.`;
  } else if (input.triggerType === "INVOICE_REMINDER_SERIES") {
    mailType = "invoice reminder";
    const stage = String(input.config.stage ?? "friendly");
    const inv = String(input.config.invoiceNumber ?? "");
    const amt = String(input.config.amount ?? "");
    tone = stage === "final" ? "Firm" : stage === "firm" ? "Direct and professional" : "Friendly";
    purpose = `${stage.charAt(0).toUpperCase() + stage.slice(1)} invoice reminder (#${inv} - ${amt})`;
    keyPoints = `Stage: ${stage}\nInvoice #: ${inv}\nAmount due: ${amt}`;
  } else {
    mailType = "meeting request";
    const title = String(input.config.meetingTitle ?? "");
    const time = String(input.config.meetingTime ?? "");
    purpose = `Meeting reminder: ${title}`;
    tone = "Friendly";
    keyPoints = `Meeting: ${title}\nScheduled time: ${time}`;
  }

  const draft = await generateMailDraft({
    companyName: input.companyName,
    senderName: input.userName,
    scope: "EXTERNAL",
    type: mailType,
    purpose,
    tone,
    recipientCompany,
    contact: recipientName,
    keyPoints,
  });

  const mail = await prisma.$transaction(async (tx) => {
    const created = await tx.mail.create({
      data: {
        companyId: input.companyId,
        authorId: input.userId,
        scope: MailScope.EXTERNAL,
        type: mailType,
        purpose,
        tone,
        recipientCompany: recipientCompany || null,
        contactName: recipientName || null,
        keyPoints,
        subject: draft.subject,
        body: draft.body,
        recipientCount: 1,
        status: MailStatus.WAITING_MANAGER,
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
        subject: draft.subject,
        body: draft.body,
        editedById: input.userId,
      },
    });

    await tx.recipient.create({
      data: {
        companyId: input.companyId,
        mailId: created.id,
        email: recipientEmail,
        name: recipientName || null,
        company: recipientCompany || null,
        deliveryStatus: "PENDING",
      },
    });

    await tx.approvalEvent.create({
      data: {
        companyId: input.companyId,
        mailId: created.id,
        actorId: input.userId,
        action: "AUTOMATION_SUBMITTED_TO_MANAGER",
        note: `Created by staff automation (${input.triggerType})`,
      },
    });

    return withReplyTo;
  });

  return mail;
}
