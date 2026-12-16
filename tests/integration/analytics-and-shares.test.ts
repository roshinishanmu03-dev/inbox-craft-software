import { afterAll, describe, expect, it } from "vitest";
import { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hashSecret } from "@/lib/crypto";
import { seedAnalyticsDataset } from "@/lib/seed-analytics-data";
import {
  getDailyReport,
  getDailyReportMails,
  getHrAnalytics,
  sendWeeklySummaryToHr,
} from "@/lib/analytics";
import { getAuthorizedSharedReport } from "@/lib/shared-reports";

const createdCompanyIds: string[] = [];

afterAll(async () => {
  if (createdCompanyIds.length > 0) {
    await prisma.company.deleteMany({ where: { id: { in: createdCompanyIds } } });
  }
  await prisma.$disconnect();
});

describe("SQL analytics, 2,000+ mail daily report, sharing & tenant isolation (real PostgreSQL)", () => {
  it("computes exact 2,050-mail day SQL aggregations, company scoping, and strict share revocation", async () => {
    const pwHash = await hashSecret("AnalyticsTest!2026");
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const targetDate = "2026-12-10";

    const companyA = await prisma.company.create({
      data: {
        name: `AnalyticsCo A ${suffix}`,
        slug: `analytics-a-${suffix}`,
        settings: {
          create: { timezone: "UTC", dailySendCap: 5000, highVolumeAlertThreshold: 1000 },
        },
      },
    });
    const companyB = await prisma.company.create({
      data: {
        name: `AnalyticsCo B ${suffix}`,
        slug: `analytics-b-${suffix}`,
        settings: {
          create: { timezone: "UTC", dailySendCap: 5000, highVolumeAlertThreshold: 1000 },
        },
      },
    });
    createdCompanyIds.push(companyA.id, companyB.id);

    const [hrA, mgrA, staffA, hrB] = await Promise.all([
      prisma.user.create({
        data: {
          email: `hr-a-${suffix}@ana.local`,
          name: "HR A",
          passwordHash: pwHash,
          role: Role.HR,
          companyId: companyA.id,
          mustChangePassword: false,
        },
      }),
      prisma.user.create({
        data: {
          email: `mgr-a-${suffix}@ana.local`,
          name: "Mgr A",
          passwordHash: pwHash,
          role: Role.MANAGER,
          companyId: companyA.id,
          mustChangePassword: false,
        },
      }),
      prisma.user.create({
        data: {
          email: `staff-a-${suffix}@ana.local`,
          name: "Staff A",
          passwordHash: pwHash,
          role: Role.STAFF,
          companyId: companyA.id,
          mustChangePassword: false,
        },
      }),
      prisma.user.create({
        data: {
          email: `hr-b-${suffix}@ana.local`,
          name: "HR B",
          passwordHash: pwHash,
          role: Role.HR,
          companyId: companyB.id,
          mustChangePassword: false,
        },
      }),
    ]);

    // Seed 2,050 mails for one day in Company A
    const seeded = await seedAnalyticsDataset({
      companyId: companyA.id,
      targetDate,
      mailCount: 2050,
    });

    // Seed a leave request in Company A
    await prisma.leaveRequest.create({
      data: {
        companyId: companyA.id,
        userId: staffA.id,
        startDate: new Date(`${targetDate}T00:00:00Z`),
        endDate: new Date(`${targetDate}T00:00:00Z`),
        reason: "Medical checkup",
        status: "APPROVED",
      },
    });

    // Verify Daily Report matches exact seeded database numbers
    const dailyA = await getDailyReport(companyA.id, targetDate);
    expect(dailyA.summary.totalMails).toBe(2050);
    expect(dailyA.summary.totalEmails).toBe(2050);
    expect(dailyA.summary.sentMails).toBe(seeded.byStatus.SENT);
    expect(dailyA.summary.rejectedMails).toBe(seeded.byStatus.REJECTED);
    expect(dailyA.summary.notSentMails).toBe(2050 - seeded.byStatus.SENT);
    expect(dailyA.summary.approvedMails).toBe(
      seeded.byStatus.APPROVED + seeded.byStatus.QUEUED + seeded.byStatus.SENT,
    );
    expect(dailyA.volumeAlert.triggered).toBe(true);
    expect(dailyA.volumeAlert.threshold).toBe(1000);
    expect(dailyA.byPerson.length).toBe(3);
    expect(dailyA.byCompany.length).toBeGreaterThanOrEqual(5);
    expect(dailyA.last7Days.length).toBe(7);

    // Why not sent breakdown sum must match total not-sent mails
    const sumWhyNotSent = dailyA.whyNotSent.reduce((acc, w) => acc + w.mails, 0);
    expect(sumWhyNotSent).toBe(dailyA.summary.notSentMails);

    // Drill-down pagination works cleanly on 2,050-mail day
    const drill = await getDailyReportMails({
      companyId: companyA.id,
      date: targetDate,
      status: "DRAFT",
      page: 1,
      limit: 25,
    });
    expect(drill.total).toBe(seeded.byStatus.DRAFT);

    // HR Analytics Overview (ALL, EXTERNAL, INTERNAL)
    const [allAnalytics, extAnalytics, intAnalytics] = await Promise.all([
      getHrAnalytics(companyA.id, "ALL"),
      getHrAnalytics(companyA.id, "EXTERNAL"),
      getHrAnalytics(companyA.id, "INTERNAL"),
    ]);
    expect(allAnalytics.kpis.emailsSent).toBe(seeded.sentEmails);
    expect(allAnalytics.kpis.bounced).toBe(seeded.bouncedEmails);
    expect(allAnalytics.kpis.opened).toBe(seeded.openedEmails);
    expect(allAnalytics.kpis.replied).toBe(seeded.repliedEmails);
    expect(allAnalytics.kpis.accepted).toBe(seeded.acceptedEmails);
    expect(allAnalytics.kpis.rejected).toBe(seeded.rejectedEmails);
    expect(extAnalytics.kpis.emailsSent).toBeLessThan(allAnalytics.kpis.emailsSent);
    expect(intAnalytics.internalMetrics.leaves.approved).toBe(1);
    expect(intAnalytics.internalMetrics.announcements.publishedCount).toBe(1);
    expect(intAnalytics.internalMetrics.announcements.readRatePct).toBeGreaterThan(0);

    // Tenant Isolation: Company B sees ZERO rows from Company A!
    const dailyB = await getDailyReport(companyB.id, targetDate);
    expect(dailyB.summary.totalMails).toBe(0);
    expect(dailyB.volumeAlert.triggered).toBe(false);

    // Report sharing: manager-only, unshared to staff, cross-company blocked, revocable
    const mgrShare = await prisma.reportShare.create({
      data: {
        companyId: companyA.id,
        createdById: hrA.id,
        title: "Daily 2050 Share",
        token: `tok-${suffix}`,
        reportType: "DAILY",
        reportDate: new Date(`${targetDate}T00:00:00Z`),
        shareWithManager: true,
        shareWithStaff: false,
      },
    });

    const mgrAccess = await getAuthorizedSharedReport({
      shareId: mgrShare.id,
      userId: mgrA.id,
      userRole: Role.MANAGER,
      companyId: companyA.id,
    });
    expect(mgrAccess.ok).toBe(true);

    const staffBlocked = await getAuthorizedSharedReport({
      shareId: mgrShare.id,
      userId: staffA.id,
      userRole: Role.STAFF,
      companyId: companyA.id,
    });
    expect(staffBlocked.ok).toBe(false);
    if (!staffBlocked.ok) expect(staffBlocked.status).toBe(403);

    const wrongCompanyBlocked = await getAuthorizedSharedReport({
      shareId: mgrShare.id,
      userId: hrB.id,
      userRole: Role.HR,
      companyId: companyB.id,
    });
    expect(wrongCompanyBlocked.ok).toBe(false);
    if (!wrongCompanyBlocked.ok) expect(wrongCompanyBlocked.status).toBe(404);

    // Revoking blocks Manager too
    await prisma.reportShare.update({
      where: { id: mgrShare.id },
      data: { isRevoked: true, revokedAt: new Date(), revokedById: hrA.id },
    });
    const mgrRevoked = await getAuthorizedSharedReport({
      shareId: mgrShare.id,
      userId: mgrA.id,
      userRole: Role.MANAGER,
      companyId: companyA.id,
    });
    expect(mgrRevoked.ok).toBe(false);
    if (!mgrRevoked.ok) expect(mgrRevoked.status).toBe(403);

    // Weekly summary email function executes cleanly
    const weekly = await sendWeeklySummaryToHr(companyA.id, hrA.id);
    expect(weekly.sentCount).toBe(1);
  });
});
