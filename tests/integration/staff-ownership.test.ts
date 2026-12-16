import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MailScope, MailStatus, ReplyOutcome, Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hashSecret } from "@/lib/crypto";
import { getStaffWorkspaceData } from "@/lib/staff-data";

describe("Staff data ownership & isolation (real PostgreSQL)", () => {
  let companyId = "";
  let staffAId = "";
  let staffBId = "";
  let staffAEmail = "";
  let staffBEmail = "";

  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

  beforeAll(async () => {
    const pwHash = await hashSecret("StaffIsolation!2026");
    const company = await prisma.company.create({
      data: {
        name: `Isolation Co ${suffix}`,
        slug: `isolation-co-${suffix}`,
      },
    });
    companyId = company.id;

    staffAEmail = `staffa-${suffix}@iso.local`;
    staffBEmail = `staffb-${suffix}@iso.local`;

    const staffA = await prisma.user.create({
      data: {
        companyId,
        name: "Staff A",
        email: staffAEmail,
        passwordHash: pwHash,
        role: Role.STAFF,
        status: UserStatus.ACTIVE,
        mustChangePassword: false,
      },
    });
    const staffB = await prisma.user.create({
      data: {
        companyId,
        name: "Staff B",
        email: staffBEmail,
        passwordHash: pwHash,
        role: Role.STAFF,
        status: UserStatus.ACTIVE,
        mustChangePassword: false,
      },
    });
    staffAId = staffA.id;
    staffBId = staffB.id;

    await prisma.mail.create({
      data: {
        companyId,
        authorId: staffAId,
        scope: MailScope.EXTERNAL,
        type: "follow-up",
        subject: "Staff A Private Mail",
        body: "Body A",
        recipientCount: 1,
        status: MailStatus.WAITING_MANAGER,
        recipients: {
          create: {
            companyId,
            email: "client-a@outside.test",
            replyOutcome: ReplyOutcome.ACCEPTED,
          },
        },
      },
    });

    await prisma.mail.create({
      data: {
        companyId,
        authorId: staffBId,
        scope: MailScope.EXTERNAL,
        type: "quotation",
        subject: "Staff B Secret Mail",
        body: "Body B",
        recipientCount: 1,
        status: MailStatus.REJECTED,
        recipients: {
          create: {
            companyId,
            email: "client-b@outside.test",
            replyOutcome: ReplyOutcome.REJECTED,
          },
        },
      },
    });

    await prisma.leaveRequest.create({
      data: {
        companyId,
        userId: staffBId,
        startDate: new Date("2026-12-20"),
        endDate: new Date("2026-12-21"),
        reason: "Staff B Private Leave",
      },
    });

    await prisma.automation.create({
      data: {
        companyId,
        createdById: staffBId,
        name: "Staff B Automation",
        triggerType: "MEETING_REMINDER",
        configJson: {},
      },
    });
  });

  afterAll(async () => {
    if (companyId) {
      await prisma.company.delete({ where: { id: companyId } }).catch(() => undefined);
    }
    await prisma.$disconnect();
  });

  it("ensures Staff A only ever sees their own mails, leave requests, automations, and numbers", async () => {
    const dataA = await getStaffWorkspaceData(companyId, staffAId, staffAEmail);
    expect(dataA.mails).toHaveLength(1);
    expect(dataA.mails[0]?.subject).toBe("Staff A Private Mail");
    expect(dataA.leaveRequests).toHaveLength(0);
    expect(dataA.automations).toHaveLength(0);
    expect(dataA.numbers.submitted).toBe(1);
    expect(dataA.numbers.rejected).toBe(0);
    expect(dataA.numbers.acceptedByCustomers).toBe(1);
    expect(dataA.numbers.rejectedByCustomers).toBe(0);

    const dataB = await getStaffWorkspaceData(companyId, staffBId, staffBEmail);
    expect(dataB.mails).toHaveLength(1);
    expect(dataB.mails[0]?.subject).toBe("Staff B Secret Mail");
    expect(dataB.leaveRequests).toHaveLength(1);
    expect(dataB.automations).toHaveLength(1);
    expect(dataB.numbers.rejected).toBe(1);
    expect(dataB.numbers.rejectedByCustomers).toBe(1);
  });
});
