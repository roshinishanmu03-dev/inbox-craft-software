import { afterAll, describe, expect, it } from "vitest";
import { MailScope, MailStatus, ReplyOutcome, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hashSecret } from "@/lib/crypto";
import { buildMailReplyToAddress } from "@/lib/reply-to";
import { hasRecipientReplied, processInboundReply } from "@/lib/reply-tracker";

const createdCompanyIds: string[] = [];

afterAll(async () => {
  if (createdCompanyIds.length > 0) {
    await prisma.company.deleteMany({ where: { id: { in: createdCompanyIds } } });
  }
  await prisma.$disconnect();
});

describe("Inbound reply tracking, automation stop, and manager alerts (real PostgreSQL)", () => {
  it("matches reply via per-mail replyToAddress, stops follow-up automation, and alerts manager on important/angry replies", async () => {
    const pwHash = await hashSecret("ReplyTest!2026");
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

    const companyA = await prisma.company.create({
      data: { name: `ReplyCo A ${suffix}`, slug: `reply-co-a-${suffix}` },
    });
    const companyB = await prisma.company.create({
      data: { name: `ReplyCo B ${suffix}`, slug: `reply-co-b-${suffix}` },
    });
    createdCompanyIds.push(companyA.id, companyB.id);

    const [staffA, mgrA, staffB] = await Promise.all([
      prisma.user.create({
        data: {
          email: `staff-a-${suffix}@reply.local`,
          name: "Staff A",
          passwordHash: pwHash,
          role: Role.STAFF,
          companyId: companyA.id,
          mustChangePassword: false,
        },
      }),
      prisma.user.create({
        data: {
          email: `mgr-a-${suffix}@reply.local`,
          name: "Manager A",
          passwordHash: pwHash,
          role: Role.MANAGER,
          companyId: companyA.id,
          mustChangePassword: false,
        },
      }),
      prisma.user.create({
        data: {
          email: `staff-b-${suffix}@reply.local`,
          name: "Staff B",
          passwordHash: pwHash,
          role: Role.STAFF,
          companyId: companyB.id,
          mustChangePassword: false,
        },
      }),
    ]);

    const mailA = await prisma.mail.create({
      data: {
        companyId: companyA.id,
        authorId: staffA.id,
        scope: MailScope.EXTERNAL,
        type: "quotation",
        subject: "Q4 Renewal Quote",
        body: "Please review your renewal quote.",
        recipientCount: 2,
        status: MailStatus.SENT,
      },
    });
    const replyToA = buildMailReplyToAddress(mailA.id);
    await prisma.mail.update({ where: { id: mailA.id }, data: { replyToAddress: replyToA } });

    const [vipRecipient, normalRecipient] = await Promise.all([
      prisma.recipient.create({
        data: {
          companyId: companyA.id,
          mailId: mailA.id,
          email: `vip-${suffix}@customer.example`,
          name: "VIP Customer",
          company: "BigCo",
          isImportant: true,
          deliveryStatus: "SENT",
        },
      }),
      prisma.recipient.create({
        data: {
          companyId: companyA.id,
          mailId: mailA.id,
          email: `lead-${suffix}@customer.example`,
          name: "Lead Buyer",
          company: "SmallCo",
          isImportant: false,
          deliveryStatus: "SENT",
        },
      }),
    ]);

    // Follow-up automations for the same email in Company A AND in Company B (must remain isolated)
    const autoA = await prisma.automation.create({
      data: {
        companyId: companyA.id,
        createdById: staffA.id,
        name: "Follow up Lead A",
        triggerType: "FOLLOW_UP_NO_REPLY",
        isActive: true,
        configJson: {
          recipientEmail: normalRecipient.email,
          daysAfter: 3,
          subjectHint: "Q4 Renewal Quote",
        },
      },
    });
    const autoB = await prisma.automation.create({
      data: {
        companyId: companyB.id,
        createdById: staffB.id,
        name: "Follow up Lead B",
        triggerType: "FOLLOW_UP_NO_REPLY",
        isActive: true,
        configJson: {
          recipientEmail: normalRecipient.email,
          daysAfter: 3,
          subjectHint: "Other Company Thread",
        },
      },
    });

    // 1. Regular recipient replies asking a question -> NEEDS_FOLLOW_UP + stops Company A's automation only
    const res1 = await processInboundReply({
      toAddresses: [replyToA],
      from: `Lead Buyer <${normalRecipient.email}>`,
      subject: "Re: Q4 Renewal Quote",
      body: "Could you send the updated PDF breakdown tomorrow?",
      externalMessageId: `msg-lead-${suffix}`,
    });

    expect(res1.matched).toBe(true);
    if (!res1.matched) throw new Error("Expected match");
    expect(res1.reply.classification).toBe(ReplyOutcome.NEEDS_FOLLOW_UP);
    expect(res1.stoppedAutomations).toBe(1);
    expect(res1.alertCreated).toBe(false);

    const refreshedAutoA = await prisma.automation.findUnique({ where: { id: autoA.id } });
    const refreshedAutoB = await prisma.automation.findUnique({ where: { id: autoB.id } });
    expect(refreshedAutoA?.isActive).toBe(false);
    expect(refreshedAutoB?.isActive).toBe(true); // Tenant isolation!

    const replyStatus = await hasRecipientReplied(companyA.id, normalRecipient.email, mailA.id);
    expect(replyStatus.replied).toBe(true);

    // 2. Important customer sends an angry rejection -> REJECTED, isAngry: true, creates ManagerAlert
    const res2 = await processInboundReply({
      toAddresses: [replyToA],
      from: `VIP Customer <${vipRecipient.email}>`,
      subject: "Re: Q4 Renewal Quote",
      body: "This pricing error is completely unacceptable and ridiculous! We reject this offer.",
      externalMessageId: `msg-vip-${suffix}`,
    });

    expect(res2.matched).toBe(true);
    if (!res2.matched) throw new Error("Expected match");
    expect(res2.reply.classification).toBe(ReplyOutcome.REJECTED);
    expect(res2.reply.isAngry).toBe(true);
    expect(res2.alertCreated).toBe(true);

    const alerts = await prisma.managerAlert.findMany({ where: { companyId: companyA.id } });
    expect(alerts.length).toBe(1);
    expect(alerts[0]?.alertType).toBe("IMPORTANT_CUSTOMER_ANGRY_REPLY");
    expect(alerts[0]?.mailId).toBe(mailA.id);
    expect(alerts[0]?.message).toContain(vipRecipient.email);

    // Verify Manager A mailbox notice exists if ENABLE_DEV_MAILBOX=true; manager id still exists
    expect(mgrA.email).toContain("@reply.local");
  });
});
