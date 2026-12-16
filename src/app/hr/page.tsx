import { Suspense } from "react";
import { Role } from "@prisma/client";
import { requireAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { AppShell } from "@/components/AppShell";
import { HrDashboardClient } from "@/components/HrDashboardClient";
import { getDailyReport, getHrAnalytics } from "@/lib/analytics";
import { getCompanyMailHealth } from "@/lib/mail-health";
import { runAutomaticMailChecks } from "@/lib/mail-checks";
import { MailScope, MailStatus, UserStatus } from "@prisma/client";

async function HrDashboardContent() {
  const auth = await requireAuth({ roles: [Role.HR] });
  const companyId = auth.user.companyId!;
  const tenantDb = forTenant(companyId);

  const [
    users,
    settings,
    recentMails,
    shares,
    analytics,
    dailyReport,
    mailHealth,
    templates,
    mailTypeRules,
    automations,
    webhookKeys,
    waitingHrMails,
    announcements,
    activeEmployeesCount,
  ] = await Promise.all([
    tenantDb.user.findMany({
      orderBy: [{ role: "asc" }, { createdAt: "desc" }],
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        status: true,
        mustChangePassword: true,
        lastLoginAt: true,
        createdAt: true,
      },
    }),
    tenantDb.companySettings.findFirst({
      select: {
        timezone: true,
        leaveRequiresHrApproval: true,
        dailySendCap: true,
        highVolumeAlertThreshold: true,
        testModeEnabled: true,
        testModeEmail: true,
      },
    }),
    tenantDb.mail.findMany({
      orderBy: { updatedAt: "desc" },
      take: 20,
      select: {
        id: true,
        subject: true,
        scope: true,
        type: true,
        status: true,
        author: { select: { name: true } },
        _count: { select: { replies: true } },
      },
    }),
    tenantDb.reportShare.findMany({
      orderBy: { createdAt: "desc" },
      take: 50,
      include: {
        createdBy: { select: { name: true, email: true } },
      },
    }),
    getHrAnalytics(companyId, "ALL"),
    getDailyReport(companyId),
    getCompanyMailHealth(companyId),
    tenantDb.template.findMany({
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, type: true, scope: true },
    }),
    tenantDb.mailTypeRule.findMany({
      orderBy: [{ level: "asc" }, { type: "asc" }],
      select: { id: true, type: true, level: true },
    }),
    tenantDb.automation.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
      include: {
        createdBy: { select: { id: true, name: true, role: true } },
        template: { select: { id: true, name: true } },
        runs: { orderBy: { createdAt: "desc" }, take: 10 },
      },
    }),
    tenantDb.companyWebhookKey.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        isActive: true,
        lastUsedAt: true,
        createdAt: true,
      },
    }),
    tenantDb.mail.findMany({
      where: {
        scope: MailScope.EXTERNAL,
        status: MailStatus.WAITING_HR,
      },
      orderBy: { updatedAt: "desc" },
      take: 100,
      include: {
        author: { select: { id: true, name: true, email: true, role: true } },
        recipients: { take: 100, select: { email: true, name: true, company: true } },
        notes: {
          orderBy: { createdAt: "asc" },
          include: { author: { select: { id: true, name: true, role: true } } },
        },
      },
    }),
    tenantDb.announcement.findMany({
      orderBy: { createdAt: "desc" },
      take: 30,
      include: {
        author: { select: { name: true } },
        _count: { select: { reads: true } },
      },
    }),
    tenantDb.user.count({ where: { status: UserStatus.ACTIVE } }),
  ]);

  const serialized = users.map((u) => ({
    ...u,
    role: u.role as "HR" | "MANAGER" | "STAFF",
    lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
    createdAt: u.createdAt.toISOString(),
  }));

  return (
    <AppShell
      userName={auth.user.name}
      userEmail={auth.user.email}
      userRole={auth.user.role}
      companyName={auth.company?.name ?? "Company"}
      homeHref="/hr"
    >
      <HrDashboardClient
        companyName={auth.company?.name ?? "Company"}
        initialSupportAccess={auth.company?.supportAccessEnabled ?? false}
        initialLeaveRequiresHr={settings?.leaveRequiresHrApproval ?? false}
        initialDailySendCap={settings?.dailySendCap ?? 5000}
        initialHighVolumeThreshold={settings?.highVolumeAlertThreshold ?? 1000}
        initialTestModeEnabled={settings?.testModeEnabled ?? false}
        initialTestModeEmail={settings?.testModeEmail ?? ""}
        initialUsers={serialized}
        initialMails={recentMails.map((m) => ({
          id: m.id,
          subject: m.subject,
          scope: m.scope,
          type: m.type,
          status: m.status,
          authorName: m.author.name,
          replyCount: m._count.replies,
        }))}
        initialAnalytics={analytics}
        initialDailyReport={dailyReport}
        initialShares={shares.map((s) => ({
          id: s.id,
          title: s.title,
          reportType: s.reportType,
          reportDate: s.reportDate.toISOString().slice(0, 10),
          shareWithManager: s.shareWithManager,
          shareWithStaff: s.shareWithStaff,
          isRevoked: s.isRevoked,
          createdAt: s.createdAt.toISOString(),
          createdBy: s.createdBy,
        }))}
        initialMailHealth={mailHealth}
        initialTemplates={templates}
        initialMailTypeRules={mailTypeRules}
        initialAutomations={automations.map((a) => ({
          id: a.id,
          name: a.name,
          roleScope: a.roleScope,
          presetKey: a.presetKey,
          triggerType: a.triggerType,
          triggerSource: a.triggerSource,
          eventName: a.eventName,
          cronExpression: a.cronExpression,
          isActive: a.isActive,
          nextRunAt: a.nextRunAt ? a.nextRunAt.toISOString() : null,
          lastRunAt: a.lastRunAt ? a.lastRunAt.toISOString() : null,
          configJson: (a.configJson as Record<string, unknown>) || {},
          createdBy: a.createdBy,
          template: a.template,
          runs: a.runs.map((r) => ({
            id: r.id,
            triggerSource: r.triggerSource,
            status: r.status,
            mailId: r.mailId,
            recipientCount: r.recipientCount,
            summary: r.summary,
            startedAt: r.startedAt.toISOString(),
          })),
        }))}
        initialWebhookKeys={webhookKeys.map((k) => ({
          ...k,
          lastUsedAt: k.lastUsedAt ? k.lastUsedAt.toISOString() : null,
          createdAt: k.createdAt.toISOString(),
        }))}
        initialHrQueue={waitingHrMails.map((m) => ({
          id: m.id,
          type: m.type,
          subject: m.subject,
          body: m.body,
          recipientCount: m.recipientCount,
          status: m.status,
          createdAt: m.createdAt.toISOString(),
          updatedAt: m.updatedAt.toISOString(),
          author: m.author,
          checks: runAutomaticMailChecks({
            subject: m.subject,
            body: m.body,
            recipientCount: m.recipientCount,
            recipients: m.recipients,
          }),
          notes: m.notes.map((n) => ({
            ...n,
            createdAt: n.createdAt.toISOString(),
          })),
        }))}
        initialAnnouncements={announcements.map((a) => ({
          id: a.id,
          title: a.title,
          body: a.body,
          publishedAt: a.publishedAt ? a.publishedAt.toISOString() : null,
          createdAt: a.createdAt.toISOString(),
          authorName: a.author.name,
          readCount: a._count.reads,
          possibleReads: activeEmployeesCount,
          readRatePct:
            activeEmployeesCount > 0
              ? Math.round((a._count.reads / activeEmployeesCount) * 100)
              : 0,
        }))}
      />
    </AppShell>
  );
}

export default function HrPage() {
  return (
    <Suspense fallback={<div className="p-8 ic-muted text-sm">Loading HR Dashboard…</div>}>
      <HrDashboardContent />
    </Suspense>
  );
}
