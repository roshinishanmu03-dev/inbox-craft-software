import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ApprovalLevel, MailScope, MailStatus, Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { forTenant, TenantScopeError } from "@/lib/tenant";
import { hashSecret } from "@/lib/crypto";

describe("Multi-tenant isolation (real PostgreSQL)", () => {
  let companyAId = "";
  let companyBId = "";
  let userAId = "";
  let userBId = "";
  let mailAId = "";
  let mailBId = "";
  let templateBId = "";

  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

  beforeAll(async () => {
    const pwHash = await hashSecret("TenantTest!2026");

    const companyA = await prisma.company.create({
      data: {
        name: `Tenant Alpha ${suffix}`,
        slug: `tenant-alpha-${suffix}`,
        settings: { create: { timezone: "UTC" } },
      },
    });
    const companyB = await prisma.company.create({
      data: {
        name: `Tenant Beta ${suffix}`,
        slug: `tenant-beta-${suffix}`,
        settings: { create: { timezone: "UTC" } },
      },
    });
    companyAId = companyA.id;
    companyBId = companyB.id;

    const userA = await prisma.user.create({
      data: {
        companyId: companyAId,
        name: "Alpha Staff",
        email: `alpha-${suffix}@test.local`,
        passwordHash: pwHash,
        role: Role.STAFF,
        status: UserStatus.ACTIVE,
        mustChangePassword: false,
      },
    });
    const userB = await prisma.user.create({
      data: {
        companyId: companyBId,
        name: "Beta Staff",
        email: `beta-${suffix}@test.local`,
        passwordHash: pwHash,
        role: Role.STAFF,
        status: UserStatus.ACTIVE,
        mustChangePassword: false,
      },
    });
    userAId = userA.id;
    userBId = userB.id;

    const mailA = await prisma.mail.create({
      data: {
        companyId: companyAId,
        authorId: userAId,
        scope: MailScope.INTERNAL,
        type: "team report",
        subject: "Alpha Secret Subject",
        body: "Alpha Secret Body",
        status: MailStatus.SENT,
      },
    });
    const mailB = await prisma.mail.create({
      data: {
        companyId: companyBId,
        authorId: userBId,
        scope: MailScope.EXTERNAL,
        type: "quotation",
        subject: "Beta Confidential Subject",
        body: "Beta Confidential Body",
        status: MailStatus.WAITING_MANAGER,
      },
    });
    mailAId = mailA.id;
    mailBId = mailB.id;

    const templateB = await prisma.template.create({
      data: {
        companyId: companyBId,
        name: "Beta Template",
        type: "quotation",
        scope: MailScope.EXTERNAL,
        subject: "Quote",
        body: "Body",
        createdById: userBId,
      },
    });
    templateBId = templateB.id;

    await prisma.mailTypeRule.create({
      data: {
        companyId: companyBId,
        type: "custom beta rule",
        level: ApprovalLevel.HR,
      },
    });
  });

  afterAll(async () => {
    if (companyAId) {
      await prisma.company.delete({ where: { id: companyAId } }).catch(() => undefined);
    }
    if (companyBId) {
      await prisma.company.delete({ where: { id: companyBId } }).catch(() => undefined);
    }
    await prisma.$disconnect();
  });

  it("prevents Company A from reading Company B's rows via findMany, findFirst, and findUnique", async () => {
    const dbA = forTenant(companyAId);

    const mails = await dbA.mail.findMany();
    expect(mails.map((m) => m.id)).toEqual([mailAId]);
    expect(mails.some((m) => m.id === mailBId)).toBe(false);

    // Even attempting to pass Company B's companyId in where filter yields zero rows
    const spoofed = await dbA.mail.findMany({ where: { companyId: companyBId } });
    expect(spoofed).toHaveLength(0);

    // findUnique with explicit select (without companyId) returns own row and blocks other tenant
    const ownMailSelected = await dbA.mail.findUnique({
      where: { id: mailAId },
      select: { id: true, subject: true },
    });
    expect(ownMailSelected).toEqual({ id: mailAId, subject: "Alpha Secret Subject" });

    const leakedMailSelected = await dbA.mail.findUnique({
      where: { id: mailBId },
      select: { id: true, subject: true },
    });
    expect(leakedMailSelected).toBeNull();

    // findUnique by Company B's primary key returns null
    const leakedMail = await dbA.mail.findUnique({ where: { id: mailBId } });
    expect(leakedMail).toBeNull();

    const leakedUser = await dbA.user.findUnique({ where: { id: userBId } });
    expect(leakedUser).toBeNull();

    const leakedTemplate = await dbA.template.findUnique({ where: { id: templateBId } });
    expect(leakedTemplate).toBeNull();

    const rulesInA = await dbA.mailTypeRule.findMany();
    expect(rulesInA).toHaveLength(0);
  });

  it("blocks Company A from updating, deleting, or creating rows for Company B", async () => {
    const dbA = forTenant(companyAId);

    await expect(
      dbA.mail.update({
        where: { id: mailBId },
        data: { subject: "Tampered" },
      }),
    ).rejects.toThrow(TenantScopeError);

    await expect(
      dbA.mail.delete({
        where: { id: mailBId },
      }),
    ).rejects.toThrow(TenantScopeError);

    await expect(
      dbA.template.create({
        data: {
          companyId: companyBId,
          name: "Cross-tenant injection",
          type: "quotation",
          scope: MailScope.EXTERNAL,
          subject: "Hi",
          body: "Body",
          createdById: userAId,
        },
      }),
    ).rejects.toThrow(TenantScopeError);
  });

  it("enforces PostgreSQL CHECK constraint: companyId nullable ONLY for ROOT_ADMIN", async () => {
    const pwHash = await hashSecret("ConstraintTest!2026");

    await expect(
      prisma.user.create({
        data: {
          email: `invalid-staff-${suffix}@test.local`,
          name: "Orphan Staff",
          passwordHash: pwHash,
          role: Role.STAFF,
          companyId: null,
        },
      }),
    ).rejects.toThrow();

    await expect(
      prisma.user.create({
        data: {
          email: `invalid-root-${suffix}@test.local`,
          name: "Tenant Root",
          passwordHash: pwHash,
          role: Role.ROOT_ADMIN,
          companyId: companyAId,
        },
      }),
    ).rejects.toThrow();
  });
});
