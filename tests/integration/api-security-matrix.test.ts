import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MailScope, MailStatus, Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { generateOpaqueToken, hashSecret, sha256 } from "@/lib/crypto";

let currentSessionCookie: string | undefined;

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "ic_session" && currentSessionCookie ? { value: currentSessionCookie } : undefined,
    set: () => undefined,
    delete: () => undefined,
  }),
  headers: async () =>
    new Headers({
      "user-agent": "Vitest-Security-Matrix/1.0",
      "x-forwarded-for": "127.0.0.1",
    }),
}));

import * as authChangePwRoute from "@/app/api/auth/change-password/route";
import * as authSessionRoute from "@/app/api/auth/session/route";
import * as rootCompaniesRoute from "@/app/api/root/companies/route";
import * as rootCompanyDetailRoute from "@/app/api/root/companies/[companyId]/route";
import * as rootCompanyUsersRoute from "@/app/api/root/companies/[companyId]/users/route";
import * as rootCompanyMailsRoute from "@/app/api/root/companies/[companyId]/mails/route";
import * as rootAuditLogsRoute from "@/app/api/root/audit-logs/route";
import * as rootUsersRoute from "@/app/api/root/users/[userId]/route";
import * as rootChangeReqRoute from "@/app/api/root/change-requests/route";
import * as rootChangeReqPatchRoute from "@/app/api/root/change-requests/[requestId]/route";

import * as hrUsersRoute from "@/app/api/hr/users/route";
import * as hrSettingsRoute from "@/app/api/hr/settings/route";
import * as hrSupportAccessRoute from "@/app/api/hr/support-access/route";
import * as hrAnalyticsRoute from "@/app/api/hr/analytics/route";
import * as hrDailyReportRoute from "@/app/api/hr/reports/daily/route";
import * as hrDailyMailsRoute from "@/app/api/hr/reports/daily/mails/route";
import * as hrExportRoute from "@/app/api/hr/reports/export/route";
import * as hrSharesRoute from "@/app/api/hr/reports/shares/route";
import * as hrSharePatchRoute from "@/app/api/hr/reports/shares/[shareId]/route";
import * as hrWeeklySummaryRoute from "@/app/api/hr/reports/weekly-summary/route";
import * as hrMailHealthRoute from "@/app/api/hr/mail-health/route";
import * as hrSuppressionsRoute from "@/app/api/hr/suppressions/route";
import * as hrSuppressionDelRoute from "@/app/api/hr/suppressions/[entryId]/route";
import * as hrWebhookKeysRoute from "@/app/api/hr/webhook-keys/route";
import * as hrWebhookKeyPatchRoute from "@/app/api/hr/webhook-keys/[keyId]/route";
import * as hrQueueRoute from "@/app/api/hr/queue/route";
import * as hrQueueDecisionRoute from "@/app/api/hr/queue/[mailId]/decision/route";
import * as hrMailRulesRoute from "@/app/api/hr/mail-type-rules/route";
import * as hrAnnouncementsRoute from "@/app/api/hr/announcements/route";

import * as managerWorkspaceRoute from "@/app/api/manager/workspace/route";
import * as managerMailsRoute from "@/app/api/manager/mails/route";
import * as managerMailPatchRoute from "@/app/api/manager/mails/[mailId]/route";
import * as managerQueueDecisionRoute from "@/app/api/manager/queue/[mailId]/decision/route";
import * as managerLeaveDecideRoute from "@/app/api/manager/leave-requests/[leaveId]/decide/route";
import * as managerDelegationsRoute from "@/app/api/manager/delegations/route";
import * as managerRemindersRoute from "@/app/api/manager/reminders/route";
import * as managerAutomationsRoute from "@/app/api/manager/automations/route";
import * as managerAutomationTrigRoute from "@/app/api/manager/automations/[automationId]/trigger/route";
import * as managerAlertReadRoute from "@/app/api/manager/alerts/[alertId]/read/route";
import * as managerGenerateRoute from "@/app/api/manager/generate/route";

import * as staffWorkspaceRoute from "@/app/api/staff/workspace/route";
import * as staffMailsRoute from "@/app/api/staff/mails/route";
import * as staffMailDetailRoute from "@/app/api/staff/mails/[mailId]/route";
import * as staffLeaveRoute from "@/app/api/staff/leave-requests/route";
import * as staffCsvRoute from "@/app/api/staff/csv-preview/route";
import * as staffGenerateRoute from "@/app/api/staff/generate/route";
import * as staffAutomationsRoute from "@/app/api/staff/automations/route";
import * as staffAutomationTrigRoute from "@/app/api/staff/automations/[automationId]/trigger/route";

import * as automationsRoute from "@/app/api/automations/route";
import * as automationIdRoute from "@/app/api/automations/[automationId]/route";
import * as automationTrigRoute from "@/app/api/automations/[automationId]/trigger/route";
import * as automationsRunDueRoute from "@/app/api/automations/run-due/route";
import * as changeReqRoute from "@/app/api/change-requests/route";
import * as changeReqIdRoute from "@/app/api/change-requests/[requestId]/route";
import * as announcementsRoute from "@/app/api/announcements/route";
import * as announcementReadRoute from "@/app/api/announcements/[announcementId]/read/route";
import * as mailDetailRoute from "@/app/api/mails/[mailId]/route";
import * as mailRecipientRoute from "@/app/api/mails/[mailId]/recipients/[recipientId]/route";
import * as mailReplyRoute from "@/app/api/mails/[mailId]/replies/[replyId]/route";
import * as mailTestReplyRoute from "@/app/api/mails/[mailId]/test-reply/route";
import * as sharedReportRoute from "@/app/api/reports/shared/[shareId]/route";
import * as sharedReportMailsRoute from "@/app/api/reports/shared/[shareId]/mails/route";
import * as sharedReportExportRoute from "@/app/api/reports/shared/[shareId]/export/route";

const createdCompanyIds: string[] = [];
const createdUserIds: string[] = [];

async function issueSessionToken(userId: string): Promise<string> {
  const raw = generateOpaqueToken(24);
  await prisma.session.create({
    data: {
      userId,
      tokenHash: sha256(raw),
      deviceFingerprint: sha256("vitest"),
      expiresAt: new Date(Date.now() + 3600_000),
    },
  });
  return raw;
}

function jsonReq(url: string, method: string, body?: unknown): Request {
  return new Request(`http://localhost:3000${url}`, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe("API security matrix: RBAC, tenant isolation, plan limits, suspension & change requests", () => {
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    const pwHash = await hashSecret("MatrixTest!2026");
    const sfx = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

    const rootUser = await prisma.user.create({
      data: {
        email: `matrix-root-${sfx}@test.local`,
        name: "Matrix Root",
        passwordHash: pwHash,
        role: Role.ROOT_ADMIN,
        companyId: null,
        mustChangePassword: false,
      },
    });
    createdUserIds.push(rootUser.id);
    tokens.ROOT = await issueSessionToken(rootUser.id);
    ids.rootUserId = rootUser.id;

    const compA = await prisma.company.create({
      data: {
        name: `MatrixCo A ${sfx}`,
        slug: `matrix-a-${sfx}`,
        domain: "matrix-a.local",
        maxUsers: 10,
        monthlyEmailLimit: 1000,
        settings: { create: { timezone: "UTC" } },
      },
    });
    const compB = await prisma.company.create({
      data: {
        name: `MatrixCo B ${sfx}`,
        slug: `matrix-b-${sfx}`,
        domain: "matrix-b.local",
        maxUsers: 10,
        monthlyEmailLimit: 1000,
        settings: { create: { timezone: "UTC" } },
      },
    });
    createdCompanyIds.push(compA.id, compB.id);
    ids.compA = compA.id;
    ids.compB = compB.id;

    const [hrA, mgrA, staffA, hrB, mgrB, staffB] = await Promise.all([
      prisma.user.create({
        data: {
          email: `hr-a-${sfx}@matrix.local`,
          name: "HR A",
          passwordHash: pwHash,
          role: Role.HR,
          companyId: compA.id,
          mustChangePassword: false,
        },
      }),
      prisma.user.create({
        data: {
          email: `mgr-a-${sfx}@matrix.local`,
          name: "Mgr A",
          passwordHash: pwHash,
          role: Role.MANAGER,
          companyId: compA.id,
          mustChangePassword: false,
        },
      }),
      prisma.user.create({
        data: {
          email: `staff-a-${sfx}@matrix.local`,
          name: "Staff A",
          passwordHash: pwHash,
          role: Role.STAFF,
          companyId: compA.id,
          mustChangePassword: false,
        },
      }),
      prisma.user.create({
        data: {
          email: `hr-b-${sfx}@matrix.local`,
          name: "HR B",
          passwordHash: pwHash,
          role: Role.HR,
          companyId: compB.id,
          mustChangePassword: false,
        },
      }),
      prisma.user.create({
        data: {
          email: `mgr-b-${sfx}@matrix.local`,
          name: "Mgr B",
          passwordHash: pwHash,
          role: Role.MANAGER,
          companyId: compB.id,
          mustChangePassword: false,
        },
      }),
      prisma.user.create({
        data: {
          email: `staff-b-${sfx}@matrix.local`,
          name: "Staff B",
          passwordHash: pwHash,
          role: Role.STAFF,
          companyId: compB.id,
          mustChangePassword: false,
        },
      }),
    ]);

    ids.hrA = hrA.id;
    ids.mgrA = mgrA.id;
    ids.staffA = staffA.id;
    ids.hrB = hrB.id;
    ids.mgrB = mgrB.id;
    ids.staffB = staffB.id;

    [tokens.HR_A, tokens.MGR_A, tokens.STAFF_A, tokens.HR_B, tokens.MGR_B, tokens.STAFF_B] =
      await Promise.all([
        issueSessionToken(hrA.id),
        issueSessionToken(mgrA.id),
        issueSessionToken(staffA.id),
        issueSessionToken(hrB.id),
        issueSessionToken(mgrB.id),
        issueSessionToken(staffB.id),
      ]);

    // Seed cross-tenant objects belonging to Company B
    const mailB = await prisma.mail.create({
      data: {
        companyId: compB.id,
        authorId: staffB.id,
        scope: MailScope.EXTERNAL,
        type: "offer letter",
        subject: "Company B Secret Offer",
        body: "Confidential offer body",
        recipientCount: 1,
        status: MailStatus.WAITING_HR,
      },
    });
    ids.mailB = mailB.id;

    const recB = await prisma.recipient.create({
      data: {
        companyId: compB.id,
        mailId: mailB.id,
        email: "candidate@external-b.test",
        name: "Candidate B",
      },
    });
    ids.recB = recB.id;

    const replyB = await prisma.mailReply.create({
      data: {
        companyId: compB.id,
        mailId: mailB.id,
        recipientId: recB.id,
        senderEmail: "candidate@external-b.test",
        toAddress: "reply@replies.local",
        subject: "Re: Offer",
        body: "Accepted",
        classificationReason: "Positive",
      },
    });
    ids.replyB = replyB.id;

    const shareB = await prisma.reportShare.create({
      data: {
        companyId: compB.id,
        createdById: hrB.id,
        title: "B Confidential Report",
        token: generateOpaqueToken(12),
        reportType: "DAILY",
        reportDate: new Date("2026-12-15T00:00:00Z"),
        shareWithManager: true,
        shareWithStaff: true,
      },
    });
    ids.shareB = shareB.id;

    const autoB = await prisma.automation.create({
      data: {
        companyId: compB.id,
        roleScope: Role.STAFF,
        name: "B Automation",
        triggerType: "FOLLOW_UP_NO_REPLY",
        triggerSource: "MANUAL",
        configJson: { subject: "Follow up", body: "Ping" },
        createdById: staffB.id,
      },
    });
    ids.autoB = autoB.id;

    const supB = await prisma.suppressionEntry.create({
      data: {
        companyId: compB.id,
        email: "blocked@b.test",
        reason: "BOUNCED",
        createdById: hrB.id,
      },
    });
    ids.supB = supB.id;

    const keyB = await prisma.companyWebhookKey.create({
      data: {
        companyId: compB.id,
        name: "B Webhook Key",
        keyPrefix: `bkey_${sfx}`,
        encryptedSecret: "enc",
        createdById: hrB.id,
      },
    });
    ids.keyB = keyB.id;

    const leaveB = await prisma.leaveRequest.create({
      data: {
        companyId: compB.id,
        userId: staffB.id,
        startDate: new Date(),
        endDate: new Date(),
        reason: "Personal B",
        status: "PENDING",
      },
    });
    ids.leaveB = leaveB.id;

    const alertB = await prisma.managerAlert.create({
      data: {
        companyId: compB.id,
        mailId: mailB.id,
        alertType: "ANGRY_REPLY",
        message: "Alert B",
      },
    });
    ids.alertB = alertB.id;

    const annB = await prisma.announcement.create({
      data: {
        companyId: compB.id,
        title: "Company B Internal Update",
        body: "Secret B update",
        authorId: hrB.id,
        publishedAt: new Date(),
      },
    });
    ids.annB = annB.id;

    const crB = await prisma.changeRequest.create({
      data: {
        companyId: compB.id,
        requestedById: hrB.id,
        title: "B Feature Request",
        details: "Please raise quota for B",
      },
    });
    ids.crB = crB.id;
  });

  afterAll(async () => {
    if (createdCompanyIds.length > 0) {
      await prisma.company.deleteMany({ where: { id: { in: createdCompanyIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it("blocks unauthenticated requests (401) on every authenticated API route", async () => {
    currentSessionCookie = undefined;

    const calls: Array<Promise<Response>> = [
      authSessionRoute.GET(),
      authChangePwRoute.POST(jsonReq("/api/auth/change-password", "POST", {})),
      rootCompaniesRoute.GET(),
      rootCompaniesRoute.POST(jsonReq("/api/root/companies", "POST", {})),
      rootCompanyDetailRoute.GET(jsonReq("/api/root/companies/x", "GET"), {
        params: Promise.resolve({ companyId: ids.compB }),
      }),
      rootCompanyDetailRoute.PATCH(jsonReq("/api/root/companies/x", "PATCH", {}), {
        params: Promise.resolve({ companyId: ids.compB }),
      }),
      rootCompanyUsersRoute.POST(jsonReq("/api/root/companies/x/users", "POST", {}), {
        params: Promise.resolve({ companyId: ids.compB }),
      }),
      rootCompanyMailsRoute.GET(jsonReq("/api/root/companies/x/mails", "GET"), {
        params: Promise.resolve({ companyId: ids.compB }),
      }),
      rootAuditLogsRoute.GET(jsonReq("/api/root/audit-logs", "GET")),
      rootUsersRoute.PATCH(jsonReq("/api/root/users/x", "PATCH", {}), {
        params: Promise.resolve({ userId: ids.staffB }),
      }),
      rootChangeReqRoute.GET(jsonReq("/api/root/change-requests", "GET")),
      rootChangeReqPatchRoute.PATCH(jsonReq("/api/root/change-requests/x", "PATCH", {}), {
        params: Promise.resolve({ requestId: ids.crB }),
      }),
      hrUsersRoute.GET(),
      hrUsersRoute.POST(jsonReq("/api/hr/users", "POST", {})),
      hrSettingsRoute.PATCH(jsonReq("/api/hr/settings", "PATCH", {})),
      hrSupportAccessRoute.POST(jsonReq("/api/hr/support-access", "POST", {})),
      hrAnalyticsRoute.GET(jsonReq("/api/hr/analytics", "GET")),
      hrDailyReportRoute.GET(jsonReq("/api/hr/reports/daily", "GET")),
      hrDailyMailsRoute.GET(jsonReq("/api/hr/reports/daily/mails", "GET")),
      hrExportRoute.GET(jsonReq("/api/hr/reports/export", "GET")),
      hrSharesRoute.GET(),
      hrSharesRoute.POST(jsonReq("/api/hr/reports/shares", "POST", {})),
      hrSharePatchRoute.PATCH(jsonReq("/api/hr/reports/shares/x", "PATCH", {}), {
        params: Promise.resolve({ shareId: ids.shareB }),
      }),
      hrWeeklySummaryRoute.POST(),
      hrMailHealthRoute.GET(jsonReq("/api/hr/mail-health", "GET")),
      hrMailHealthRoute.PATCH(jsonReq("/api/hr/mail-health", "PATCH", {})),
      hrSuppressionsRoute.GET(),
      hrSuppressionsRoute.POST(jsonReq("/api/hr/suppressions", "POST", {})),
      hrSuppressionDelRoute.DELETE(jsonReq("/api/hr/suppressions/x", "DELETE"), {
        params: Promise.resolve({ entryId: ids.supB }),
      }),
      hrWebhookKeysRoute.GET(),
      hrWebhookKeysRoute.POST(jsonReq("/api/hr/webhook-keys", "POST", {})),
      hrWebhookKeyPatchRoute.PATCH(jsonReq("/api/hr/webhook-keys/x", "PATCH", {}), {
        params: Promise.resolve({ keyId: ids.keyB }),
      }),
      hrQueueRoute.GET(),
      hrQueueDecisionRoute.POST(jsonReq("/api/hr/queue/x/decision", "POST", {}), {
        params: Promise.resolve({ mailId: ids.mailB }),
      }),
      hrMailRulesRoute.GET(),
      hrMailRulesRoute.POST(jsonReq("/api/hr/mail-type-rules", "POST", {})),
      hrAnnouncementsRoute.GET(),
      hrAnnouncementsRoute.POST(jsonReq("/api/hr/announcements", "POST", {})),
      managerWorkspaceRoute.GET(),
      managerMailsRoute.POST(jsonReq("/api/manager/mails", "POST", {})),
      managerMailPatchRoute.PATCH(jsonReq("/api/manager/mails/x", "PATCH", {}), {
        params: Promise.resolve({ mailId: ids.mailB }),
      }),
      managerQueueDecisionRoute.POST(jsonReq("/api/manager/queue/x/decision", "POST", {}), {
        params: Promise.resolve({ mailId: ids.mailB }),
      }),
      managerLeaveDecideRoute.POST(jsonReq("/api/manager/leave-requests/x/decide", "POST", {}), {
        params: Promise.resolve({ leaveId: ids.leaveB }),
      }),
      managerDelegationsRoute.POST(jsonReq("/api/manager/delegations", "POST", {})),
      managerRemindersRoute.POST(),
      managerAutomationsRoute.POST(jsonReq("/api/manager/automations", "POST", {})),
      managerAutomationTrigRoute.POST(jsonReq("/api/manager/automations/x/trigger", "POST"), {
        params: Promise.resolve({ automationId: ids.autoB }),
      }),
      managerAlertReadRoute.POST(jsonReq("/api/manager/alerts/x/read", "POST"), {
        params: Promise.resolve({ alertId: ids.alertB }),
      }),
      managerGenerateRoute.POST(jsonReq("/api/manager/generate", "POST", {})),
      staffWorkspaceRoute.GET(),
      staffMailsRoute.GET(jsonReq("/api/staff/mails", "GET")),
      staffMailsRoute.POST(jsonReq("/api/staff/mails", "POST", {})),
      staffMailDetailRoute.GET(jsonReq("/api/staff/mails/x", "GET"), {
        params: Promise.resolve({ mailId: ids.mailB }),
      }),
      staffMailDetailRoute.PATCH(jsonReq("/api/staff/mails/x", "PATCH", {}), {
        params: Promise.resolve({ mailId: ids.mailB }),
      }),
      staffLeaveRoute.GET(),
      staffLeaveRoute.POST(jsonReq("/api/staff/leave-requests", "POST", {})),
      staffCsvRoute.POST(jsonReq("/api/staff/csv-preview", "POST", {})),
      staffGenerateRoute.POST(jsonReq("/api/staff/generate", "POST", {})),
      staffAutomationsRoute.GET(),
      staffAutomationsRoute.POST(jsonReq("/api/staff/automations", "POST", {})),
      staffAutomationTrigRoute.POST(jsonReq("/api/staff/automations/x/trigger", "POST"), {
        params: Promise.resolve({ automationId: ids.autoB }),
      }),
      automationsRoute.GET(),
      automationsRoute.POST(jsonReq("/api/automations", "POST", {})),
      automationIdRoute.PATCH(jsonReq("/api/automations/x", "PATCH", {}), {
        params: Promise.resolve({ automationId: ids.autoB }),
      }),
      automationIdRoute.DELETE(jsonReq("/api/automations/x", "DELETE"), {
        params: Promise.resolve({ automationId: ids.autoB }),
      }),
      automationTrigRoute.POST(jsonReq("/api/automations/x/trigger", "POST", {}), {
        params: Promise.resolve({ automationId: ids.autoB }),
      }),
      automationsRunDueRoute.POST(),
      changeReqRoute.GET(jsonReq("/api/change-requests", "GET")),
      changeReqRoute.POST(jsonReq("/api/change-requests", "POST", {})),
      changeReqIdRoute.PATCH(jsonReq("/api/change-requests/x", "PATCH", {}), {
        params: Promise.resolve({ requestId: ids.crB }),
      }),
      announcementsRoute.GET(),
      announcementReadRoute.POST(jsonReq("/api/announcements/x/read", "POST"), {
        params: Promise.resolve({ announcementId: ids.annB }),
      }),
      mailDetailRoute.GET(jsonReq("/api/mails/x", "GET"), {
        params: Promise.resolve({ mailId: ids.mailB }),
      }),
      mailRecipientRoute.PATCH(jsonReq("/api/mails/x/recipients/y", "PATCH", {}), {
        params: Promise.resolve({ mailId: ids.mailB, recipientId: ids.recB }),
      }),
      mailReplyRoute.PATCH(jsonReq("/api/mails/x/replies/y", "PATCH", {}), {
        params: Promise.resolve({ mailId: ids.mailB, replyId: ids.replyB }),
      }),
      mailTestReplyRoute.POST(jsonReq("/api/mails/x/test-reply", "POST", {}), {
        params: Promise.resolve({ mailId: ids.mailB }),
      }),
      sharedReportRoute.GET(jsonReq("/api/reports/shared/x", "GET"), {
        params: Promise.resolve({ shareId: ids.shareB }),
      }),
      sharedReportMailsRoute.GET(jsonReq("/api/reports/shared/x/mails", "GET"), {
        params: Promise.resolve({ shareId: ids.shareB }),
      }),
      sharedReportExportRoute.GET(jsonReq("/api/reports/shared/x/export", "GET"), {
        params: Promise.resolve({ shareId: ids.shareB }),
      }),
    ];

    const responses = await Promise.all(calls);
    for (const res of responses) {
      expect(res.status).toBe(401);
    }
  });

  it("blocks wrong roles (403) across Root, HR, Manager, and Staff endpoints", async () => {
    // STAFF trying Root / HR / Manager routes
    currentSessionCookie = tokens.STAFF_A;
    for (const res of await Promise.all([
      rootCompaniesRoute.GET(),
      rootChangeReqRoute.GET(jsonReq("/api/root/change-requests", "GET")),
      hrUsersRoute.GET(),
      hrQueueRoute.GET(),
      hrMailRulesRoute.GET(),
      hrAnnouncementsRoute.GET(),
      hrMailHealthRoute.GET(jsonReq("/api/hr/mail-health", "GET")),
      hrWebhookKeysRoute.GET(),
      hrAnalyticsRoute.GET(jsonReq("/api/hr/analytics", "GET")),
      managerWorkspaceRoute.GET(),
      managerQueueDecisionRoute.POST(jsonReq("/api/manager/queue/x/decision", "POST", {}), {
        params: Promise.resolve({ mailId: ids.mailB }),
      }),
    ])) {
      expect(res.status).toBe(403);
    }

    // MANAGER trying Root / HR / Staff routes
    currentSessionCookie = tokens.MGR_A;
    for (const res of await Promise.all([
      rootCompaniesRoute.GET(),
      hrUsersRoute.POST(jsonReq("/api/hr/users", "POST", {})),
      hrQueueDecisionRoute.POST(jsonReq("/api/hr/queue/x/decision", "POST", {}), {
        params: Promise.resolve({ mailId: ids.mailB }),
      }),
      hrMailRulesRoute.POST(jsonReq("/api/hr/mail-type-rules", "POST", {})),
      staffWorkspaceRoute.GET(),
      staffLeaveRoute.GET(),
      staffLeaveRoute.POST(jsonReq("/api/staff/leave-requests", "POST", {})),
    ])) {
      expect(res.status).toBe(403);
    }

    // HR trying Root / Manager / Staff routes
    currentSessionCookie = tokens.HR_A;
    for (const res of await Promise.all([
      rootCompaniesRoute.GET(),
      rootCompanyDetailRoute.PATCH(jsonReq("/api/root/companies/x", "PATCH", {}), {
        params: Promise.resolve({ companyId: ids.compA }),
      }),
      managerWorkspaceRoute.GET(),
      staffWorkspaceRoute.GET(),
    ])) {
      expect(res.status).toBe(403);
    }

    // ROOT_ADMIN trying tenant-scoped Company Change Request route
    currentSessionCookie = tokens.ROOT;
    const rootCrRes = await changeReqRoute.GET(jsonReq("/api/change-requests", "GET"));
    expect(rootCrRes.status).toBe(403);
  });

  it("enforces cross-company tenant isolation (Company A cannot access or mutate Company B rows)", async () => {
    // HR_A targeting Company B objects -> 403/404
    currentSessionCookie = tokens.HR_A;
    expect(
      (
        await hrQueueDecisionRoute.POST(
          jsonReq(`/api/hr/queue/${ids.mailB}/decision`, "POST", { action: "APPROVE" }),
          { params: Promise.resolve({ mailId: ids.mailB }) },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await hrSharePatchRoute.PATCH(
          jsonReq(`/api/hr/reports/shares/${ids.shareB}`, "PATCH", { isRevoked: true }),
          { params: Promise.resolve({ shareId: ids.shareB }) },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await hrSuppressionDelRoute.DELETE(jsonReq(`/api/hr/suppressions/${ids.supB}`, "DELETE"), {
          params: Promise.resolve({ entryId: ids.supB }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await hrWebhookKeyPatchRoute.PATCH(
          jsonReq(`/api/hr/webhook-keys/${ids.keyB}`, "PATCH", { isActive: false }),
          { params: Promise.resolve({ keyId: ids.keyB }) },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await mailDetailRoute.GET(jsonReq(`/api/mails/${ids.mailB}`, "GET"), {
          params: Promise.resolve({ mailId: ids.mailB }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await sharedReportRoute.GET(jsonReq(`/api/reports/shared/${ids.shareB}`, "GET"), {
          params: Promise.resolve({ shareId: ids.shareB }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await announcementReadRoute.POST(jsonReq(`/api/announcements/${ids.annB}/read`, "POST"), {
          params: Promise.resolve({ announcementId: ids.annB }),
        })
      ).status,
    ).toBe(404);

    // MGR_A targeting Company B alerts/leaves/automations -> 404
    currentSessionCookie = tokens.MGR_A;
    expect(
      (
        await managerAlertReadRoute.POST(
          jsonReq(`/api/manager/alerts/${ids.alertB}/read`, "POST"),
          { params: Promise.resolve({ alertId: ids.alertB }) },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await managerLeaveDecideRoute.POST(
          jsonReq(`/api/manager/leave-requests/${ids.leaveB}/decide`, "POST", {
            decision: "APPROVED",
          }),
          { params: Promise.resolve({ leaveId: ids.leaveB }) },
        )
      ).status,
    ).toBe(404);

    // STAFF_A targeting Company B mails/automations/change-requests -> 404
    currentSessionCookie = tokens.STAFF_A;
    expect(
      (
        await automationIdRoute.PATCH(
          jsonReq(`/api/automations/${ids.autoB}`, "PATCH", { isActive: false }),
          { params: Promise.resolve({ automationId: ids.autoB }) },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await changeReqIdRoute.PATCH(
          jsonReq(`/api/change-requests/${ids.crB}`, "PATCH", { action: "MARK_SEEN" }),
          { params: Promise.resolve({ requestId: ids.crB }) },
        )
      ).status,
    ).toBe(404);
  });

  it("enforces user quotas, monthly email quotas, company suspend/reactivate, and Root change-request inbox", async () => {
    // 1. Root Admin sets strict plan limits on Company A (maxUsers=3, monthlyEmailLimit=2)
    currentSessionCookie = tokens.ROOT;
    const planRes = await rootCompanyDetailRoute.PATCH(
      jsonReq(`/api/root/companies/${ids.compA}`, "PATCH", {
        action: "UPDATE_PLAN",
        plan: "STARTER",
        maxUsers: 3,
        monthlyEmailLimit: 2,
      }),
      { params: Promise.resolve({ companyId: ids.compA }) },
    );
    expect(planRes.status).toBe(200);

    // Company A already has 3 users (HR_A, MGR_A, STAFF_A): creating a 4th user must fail
    currentSessionCookie = tokens.HR_A;
    const overUserRes = await hrUsersRoute.POST(
      jsonReq("/api/hr/users", "POST", {
        name: "Extra Staff",
        email: `extra-${Date.now()}@matrix.local`,
        role: "STAFF",
      }),
    );
    expect(overUserRes.status).toBe(403);
    expect((await overUserRes.json()).error).toContain("User limit reached");

    // Staff A trying to submit to 3 recipients (> monthlyEmailLimit=2) must fail
    currentSessionCookie = tokens.STAFF_A;
    const overMailRes = await staffMailsRoute.POST(
      jsonReq("/api/staff/mails", "POST", {
        action: "SUBMIT",
        scope: "EXTERNAL",
        type: "follow-up",
        subject: "Quota test",
        body: "Hello team",
        recipients: [{ email: "r1@ext.test" }, { email: "r2@ext.test" }, { email: "r3@ext.test" }],
      }),
    );
    expect(overMailRes.status).toBe(403);
    expect((await overMailRes.json()).error).toContain("Monthly email quota exceeded");

    // 2. Staff A submits a Change Request -> Root updates with question -> Staff replies -> Root marks DONE
    const crCreate = await changeReqRoute.POST(
      jsonReq("/api/change-requests", "POST", {
        title: "Raise Company A limits",
        details: "We need Growth plan limits for campaign launch.",
      }),
    );
    expect(crCreate.status).toBe(201);
    const crJson = await crCreate.json();
    const crId = crJson.request.id as string;

    currentSessionCookie = tokens.ROOT;
    const rootInbox = await rootChangeReqRoute.GET(jsonReq("/api/root/change-requests", "GET"));
    expect(rootInbox.status).toBe(200);
    const rootInboxJson = await rootInbox.json();
    expect(rootInboxJson.requests.some((r: { id: string }) => r.id === crId)).toBe(true);

    const rootAsk = await rootChangeReqPatchRoute.PATCH(
      jsonReq(`/api/root/change-requests/${crId}`, "PATCH", {
        status: "IN_PROGRESS",
        rootNote: "Reviewing usage patterns",
        rootQuestion: "How many seats do you need next quarter?",
      }),
      { params: Promise.resolve({ requestId: crId }) },
    );
    expect(rootAsk.status).toBe(200);

    currentSessionCookie = tokens.STAFF_A;
    const staffCheck = await changeReqRoute.GET(jsonReq("/api/change-requests", "GET"));
    const staffCheckJson = await staffCheck.json();
    expect(staffCheckJson.unreadCount).toBeGreaterThanOrEqual(1);

    const replyRes = await changeReqIdRoute.PATCH(
      jsonReq(`/api/change-requests/${crId}`, "PATCH", {
        action: "REPLY_QUESTION",
        reply: "15 seats and 25,000 monthly emails.",
      }),
      { params: Promise.resolve({ requestId: crId }) },
    );
    expect(replyRes.status).toBe(200);

    currentSessionCookie = tokens.ROOT;
    const rootDone = await rootChangeReqPatchRoute.PATCH(
      jsonReq(`/api/root/change-requests/${crId}`, "PATCH", {
        status: "DONE",
        rootNote: "Upgraded to GROWTH plan.",
      }),
      { params: Promise.resolve({ requestId: crId }) },
    );
    expect(rootDone.status).toBe(200);

    // 3. Suspend Company A -> active sessions revoked & requests fail until reactivated
    const suspendRes = await rootCompanyDetailRoute.PATCH(
      jsonReq(`/api/root/companies/${ids.compA}`, "PATCH", { action: "SUSPEND" }),
      { params: Promise.resolve({ companyId: ids.compA }) },
    );
    expect(suspendRes.status).toBe(200);
    expect((await suspendRes.json()).company.isActive).toBe(false);

    currentSessionCookie = tokens.STAFF_A;
    const afterSuspend = await staffWorkspaceRoute.GET();
    expect(afterSuspend.status).toBe(401);

    // Reactivate Company A
    currentSessionCookie = tokens.ROOT;
    const reactivateRes = await rootCompanyDetailRoute.PATCH(
      jsonReq(`/api/root/companies/${ids.compA}`, "PATCH", { action: "REACTIVATE" }),
      { params: Promise.resolve({ companyId: ids.compA }) },
    );
    expect(reactivateRes.status).toBe(200);
    expect((await reactivateRes.json()).company.isActive).toBe(true);

    // Restore inactive flag cleanup if needed
    await prisma.user.update({ where: { id: ids.hrA }, data: { status: UserStatus.ACTIVE } });
  });
});
