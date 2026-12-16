import { afterAll, describe, expect, it } from "vitest";
import { ApprovalLevel, MailScope, MailStatus, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hashSecret } from "@/lib/crypto";
import {
  dispatchAutomationEvent,
  executeAutomationById,
  runDueScheduledAutomations,
} from "@/lib/automation-engine";
import { getCompanyMailHealth } from "@/lib/mail-health";
import {
  createCompanyWebhookKey,
  signAutomationWebhookPayload,
  verifyCompanyWebhookRequest,
} from "@/lib/webhook-keys";

const createdCompanyIds: string[] = [];

afterAll(async () => {
  if (createdCompanyIds.length > 0) {
    await prisma.company.deleteMany({ where: { id: { in: createdCompanyIds } } });
  }
  await prisma.$disconnect();
});

describe("Universal automation engine, signed webhooks, events, and mail health (real PostgreSQL)", () => {
  it("enforces role/rule approval paths, runs due schedules & events, verifies signed webhooks, and warns above 3% bounce rate", async () => {
    const pwHash = await hashSecret("AutoEngine!2026");
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

    const company = await prisma.company.create({
      data: {
        name: `AutoHealth Co ${suffix}`,
        slug: `auto-health-${suffix}`,
        domain: "nonexistent-health-domain.invalid",
        settings: { create: { timezone: "UTC", dkimSelector: "resend" } },
      },
    });
    createdCompanyIds.push(company.id);

    const [hr, mgr, staff] = await Promise.all([
      prisma.user.create({
        data: {
          email: `hr-${suffix}@auto.local`,
          name: "HR Auto",
          passwordHash: pwHash,
          role: Role.HR,
          companyId: company.id,
          mustChangePassword: false,
        },
      }),
      prisma.user.create({
        data: {
          email: `mgr-${suffix}@auto.local`,
          name: "Mgr Auto",
          passwordHash: pwHash,
          role: Role.MANAGER,
          companyId: company.id,
          mustChangePassword: false,
        },
      }),
      prisma.user.create({
        data: {
          email: `staff-${suffix}@auto.local`,
          name: "Staff Auto",
          passwordHash: pwHash,
          role: Role.STAFF,
          companyId: company.id,
          mustChangePassword: false,
        },
      }),
    ]);

    await prisma.mailTypeRule.createMany({
      data: [
        { companyId: company.id, type: "follow-up", level: ApprovalLevel.MANAGER },
        { companyId: company.id, type: "legal or compliance", level: ApprovalLevel.HR },
        { companyId: company.id, type: "team report", level: ApprovalLevel.MANAGER },
      ],
    });

    // 1. Due scheduled automation created by MANAGER for HR-level external mail -> WAITING_HR
    const dueAuto = await prisma.automation.create({
      data: {
        companyId: company.id,
        roleScope: Role.MANAGER,
        createdById: mgr.id,
        name: "Scheduled Contract Review",
        presetKey: "HR_CONTRACT_REMINDER",
        triggerType: "SCHEDULE",
        triggerSource: "SCHEDULE",
        cronExpression: "0 9 * * 1",
        isActive: true,
        nextRunAt: new Date(Date.now() - 60_000),
        configJson: {
          scope: MailScope.EXTERNAL,
          mailType: "legal or compliance",
          recipients: [{ email: `client-${suffix}@example.com`, name: "Client Legal" }],
        },
      },
    });

    const dueResults = await runDueScheduledAutomations(company.id);
    expect(dueResults.length).toBe(1);
    const dueMail = await prisma.mail.findFirstOrThrow({
      where: { companyId: company.id, authorId: mgr.id },
    });
    expect(dueMail.status).toBe(MailStatus.WAITING_HR);

    // 2. Staff external automation -> WAITING_MANAGER; turned OFF -> SKIPPED
    const staffAuto = await prisma.automation.create({
      data: {
        companyId: company.id,
        roleScope: Role.STAFF,
        createdById: staff.id,
        name: "Staff Scheduled Follow-up",
        triggerType: "SCHEDULE",
        triggerSource: "SCHEDULE",
        cronExpression: "0 10 * * *",
        isActive: true,
        configJson: {
          scope: MailScope.EXTERNAL,
          mailType: "follow-up",
          recipients: [{ email: `lead-${suffix}@example.com`, name: "Lead" }],
        },
      },
    });
    const staffRun = await executeAutomationById({
      automationId: staffAuto.id,
      companyId: company.id,
      triggerSource: "SCHEDULE",
    });
    expect(staffRun.ok).toBe(true);
    if (staffRun.ok) expect(staffRun.mail.status).toBe(MailStatus.WAITING_MANAGER);

    await prisma.automation.update({ where: { id: staffAuto.id }, data: { isActive: false } });
    const pausedRun = await executeAutomationById({
      automationId: staffAuto.id,
      companyId: company.id,
      triggerSource: "MANUAL",
    });
    expect(pausedRun.ok).toBe(false);

    // 3. Event trigger: NEW_EMPLOYEE_ADDED internal -> SENT directly
    await prisma.automation.create({
      data: {
        companyId: company.id,
        roleScope: Role.HR,
        createdById: hr.id,
        name: "HR Onboarding Welcome",
        presetKey: "HR_ONBOARDING_SERIES",
        triggerType: "EVENT",
        triggerSource: "EVENT",
        eventName: "NEW_EMPLOYEE_ADDED",
        isActive: true,
        configJson: {
          scope: MailScope.INTERNAL,
          mailType: "team report",
        },
      },
    });

    const eventResults = await dispatchAutomationEvent({
      companyId: company.id,
      eventName: "NEW_EMPLOYEE_ADDED",
      recipients: [{ email: staff.email, name: staff.name }],
      eventContext: { name: staff.name, event: "NEW_EMPLOYEE_ADDED" },
      actorId: hr.id,
    });
    expect(eventResults.length).toBe(1);
    expect(eventResults[0]?.ok).toBe(true);

    // 4. Signed webhook verification
    const { key, signingSecret } = await createCompanyWebhookKey({
      companyId: company.id,
      actorId: hr.id,
      name: "Test Key",
    });
    const payload = JSON.stringify({ event: "deal_won" });
    const signed = signAutomationWebhookPayload({ rawBody: payload, signingSecret });
    const verified = await verifyCompanyWebhookRequest({
      apiKey: key.keyPrefix,
      signatureHeader: signed.signature,
      timestampHeader: signed.timestamp,
      rawBody: payload,
    });
    expect(verified.ok).toBe(true);

    const badSig = await verifyCompanyWebhookRequest({
      apiKey: key.keyPrefix,
      signatureHeader: "t=1700000000,v1=deadbeef",
      timestampHeader: "1700000000",
      rawBody: payload,
    });
    expect(badSig.ok).toBe(false);

    // 5. Bounce rate > 3% triggers health warning
    const healthMail = await prisma.mail.create({
      data: {
        companyId: company.id,
        authorId: hr.id,
        scope: MailScope.EXTERNAL,
        type: "follow-up",
        subject: "Health Sample",
        body: "Body",
        recipientCount: 10,
        status: MailStatus.SENT,
      },
    });
    await prisma.recipient.createMany({
      data: Array.from({ length: 10 }, (_, idx) => ({
        companyId: company.id,
        mailId: healthMail.id,
        email: `r${idx}-${suffix}@example.com`,
        deliveryStatus: idx === 0 ? "BOUNCED" : "DELIVERED", // 10% bounce > 3%
      })),
    });

    const health = await getCompanyMailHealth(company.id);
    expect(health.rates.bounceRatePct).toBeGreaterThan(3);
    expect(health.rates.warningAbove3Pct).toBe(true);
    expect(health.dns.spf.status).toBe("FAIL");

    // Verify run history rows recorded
    const runs = await prisma.automationRun.findMany({ where: { companyId: company.id } });
    expect(runs.length).toBeGreaterThanOrEqual(4);
    expect(dueAuto.id).toBeTruthy();
  });
});
