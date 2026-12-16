import {
  ApprovalLevel,
  MailScope,
  MailStatus,
  ReplyOutcome,
  Role,
  UserStatus,
} from "@prisma/client";
import { forTenant } from "@/lib/tenant";
import { runAutomaticMailChecks } from "@/lib/mail-checks";

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export async function getManagerWorkspaceData(companyId: string, managerId: string) {
  const tenantDb = forTenant(companyId);
  const now = new Date();

  const queueInclude = {
    author: { select: { id: true, name: true, email: true, role: true } },
    recipients: {
      take: 100,
      select: { email: true, name: true, company: true },
    },
    notes: {
      orderBy: { createdAt: "asc" as const },
      include: { author: { select: { id: true, name: true, role: true } } },
    },
    approvalEvents: {
      orderBy: { createdAt: "asc" as const },
      include: { actor: { select: { id: true, name: true, role: true } } },
    },
    _count: { select: { versions: true, replies: true } },
  };

  const [
    mailTypeRules,
    templates,
    companySettings,
    companyUsers,
    activeExternalMails,
    recentDoneExternalMails,
    myMails,
    leaveRequests,
    activeDelegations,
    sharedReports,
    automations,
    managerAlerts,
  ] = await Promise.all([
    tenantDb.mailTypeRule.findMany({
      orderBy: [{ level: "asc" }, { type: "asc" }],
      select: { id: true, type: true, level: true },
    }),
    tenantDb.template.findMany({
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, type: true, scope: true, subject: true, body: true },
    }),
    tenantDb.companySettings.findFirst({
      select: { leaveRequiresHrApproval: true, timezone: true },
    }),
    tenantDb.user.findMany({
      where: { status: UserStatus.ACTIVE },
      orderBy: [{ role: "asc" }, { name: "asc" }],
      select: { id: true, name: true, email: true, role: true },
    }),
    tenantDb.mail.findMany({
      where: {
        scope: MailScope.EXTERNAL,
        authorId: { not: managerId },
        status: {
          in: [MailStatus.WAITING_MANAGER, MailStatus.WAITING_HR, MailStatus.CHANGES_REQUESTED],
        },
      },
      orderBy: { updatedAt: "desc" },
      take: 250,
      include: queueInclude,
    }),
    tenantDb.mail.findMany({
      where: {
        scope: MailScope.EXTERNAL,
        authorId: { not: managerId },
        status: {
          in: [
            MailStatus.APPROVED,
            MailStatus.QUEUED,
            MailStatus.REJECTED,
            MailStatus.SENT,
            MailStatus.FAILED,
          ],
        },
      },
      orderBy: { updatedAt: "desc" },
      take: 50,
      include: queueInclude,
    }),
    tenantDb.mail.findMany({
      where: { authorId: managerId },
      orderBy: { updatedAt: "desc" },
      take: 100,
      include: {
        notes: {
          orderBy: { createdAt: "asc" },
          include: { author: { select: { id: true, name: true, role: true } } },
        },
        versions: {
          orderBy: { versionNumber: "desc" },
          take: 5,
        },
        _count: { select: { versions: true, notes: true, replies: true } },
      },
    }),
    tenantDb.leaveRequest.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
      include: {
        user: { select: { id: true, name: true, email: true, role: true } },
        reviewedBy: { select: { id: true, name: true, role: true } },
        mail: { select: { id: true, subject: true, body: true, createdAt: true } },
      },
    }),
    tenantDb.approvalDelegation.findMany({
      where: { isActive: true },
      orderBy: { createdAt: "desc" },
      include: {
        fromManager: { select: { id: true, name: true, email: true } },
        toManager: { select: { id: true, name: true, email: true } },
      },
    }),
    tenantDb.reportShare.findMany({
      where: {
        isRevoked: false,
        shareWithManager: true,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        title: true,
        token: true,
        reportType: true,
        reportDate: true,
        createdAt: true,
      },
    }),
    tenantDb.automation.findMany({
      where: { OR: [{ createdById: managerId }, { roleScope: Role.STAFF }] },
      orderBy: { createdAt: "desc" },
      include: {
        createdBy: { select: { id: true, name: true, role: true } },
        template: { select: { id: true, name: true } },
        runs: { orderBy: { createdAt: "desc" }, take: 10 },
      },
    }),
    tenantDb.managerAlert.findMany({
      orderBy: [{ isRead: "asc" }, { createdAt: "desc" }],
      take: 25,
      include: {
        mail: { select: { id: true, subject: true } },
      },
    }),
  ]);

  const ruleMap = new Map<string, ApprovalLevel>();
  for (const r of mailTypeRules) {
    ruleMap.set(r.type.toLowerCase(), r.level);
  }

  const queueMails = [...activeExternalMails, ...recentDoneExternalMails].map((m) => {
    const ruleLevel = ruleMap.get(m.type.toLowerCase()) ?? ApprovalLevel.MANAGER;
    const isWaitingOver24h =
      m.status === MailStatus.WAITING_MANAGER &&
      now.getTime() - m.updatedAt.getTime() > TWENTY_FOUR_HOURS_MS;

    const checks = runAutomaticMailChecks({
      subject: m.subject,
      body: m.body,
      recipientCount: m.recipientCount,
      recipients: m.recipients,
    });

    return {
      id: m.id,
      scope: m.scope,
      type: m.type,
      ruleLevel,
      subject: m.subject,
      body: m.body,
      recipientCount: m.recipientCount,
      status: m.status,
      notSentReason: m.notSentReason,
      isWaitingOver24h,
      createdAt: m.createdAt.toISOString(),
      updatedAt: m.updatedAt.toISOString(),
      author: m.author,
      checks,
      versionCount: m._count.versions,
      replyCount: m._count.replies,
      notes: m.notes.map((n) => ({
        ...n,
        createdAt: n.createdAt.toISOString(),
      })),
      approvalEvents: m.approvalEvents.map((ev) => ({
        ...ev,
        createdAt: ev.createdAt.toISOString(),
      })),
    };
  });

  // Compute Team Numbers ONLY (per person for staff members in the company)
  const staffMembers = companyUsers.filter((u) => u.role === Role.STAFF);
  const [staffMailGroups, customerOutcomeRows] = await Promise.all([
    tenantDb.mail.groupBy({
      by: ["authorId", "status"],
      where: { authorId: { in: staffMembers.map((s) => s.id) } },
      _count: { _all: true },
    }),
    tenantDb.recipient.findMany({
      where: {
        replyOutcome: { in: [ReplyOutcome.ACCEPTED, ReplyOutcome.REJECTED] },
        mail: {
          companyId,
          authorId: { in: staffMembers.map((s) => s.id) },
        },
      },
      select: {
        replyOutcome: true,
        mail: { select: { authorId: true } },
      },
    }),
  ]);

  const teamNumbers = staffMembers.map((member) => {
    const countFor = (statuses: MailStatus[]) =>
      staffMailGroups
        .filter((g) => g.authorId === member.id && statuses.includes(g.status))
        .reduce((sum, g) => sum + g._count._all, 0);

    const customerAccepted = customerOutcomeRows.filter(
      (r) => r.mail.authorId === member.id && r.replyOutcome === ReplyOutcome.ACCEPTED,
    ).length;
    const customerRejected = customerOutcomeRows.filter(
      (r) => r.mail.authorId === member.id && r.replyOutcome === ReplyOutcome.REJECTED,
    ).length;

    return {
      userId: member.id,
      name: member.name,
      email: member.email,
      drafts: countFor([MailStatus.DRAFT]),
      submitted: countFor([
        MailStatus.WAITING_MANAGER,
        MailStatus.WAITING_HR,
        MailStatus.CHANGES_REQUESTED,
      ]),
      approved: countFor([MailStatus.APPROVED, MailStatus.QUEUED]),
      rejected: countFor([MailStatus.REJECTED]),
      sent: countFor([MailStatus.SENT]),
      customerAccepted,
      customerRejected,
    };
  });

  const outgoingDelegation = activeDelegations.find((d) => d.fromManagerId === managerId) ?? null;
  const incomingDelegations = activeDelegations.filter((d) => d.toManagerId === managerId);
  const otherManagers = companyUsers.filter((u) => u.role === Role.MANAGER && u.id !== managerId);

  return {
    mailTypeRules,
    templates,
    leaveRequiresHrApproval: companySettings?.leaveRequiresHrApproval ?? false,
    teamMembers: companyUsers,
    otherManagers,
    queueMails,
    myMails: myMails.map((m) => ({
      id: m.id,
      scope: m.scope,
      type: m.type,
      ruleLevel: ruleMap.get(m.type.toLowerCase()) ?? ApprovalLevel.MANAGER,
      subject: m.subject,
      body: m.body,
      recipientCount: m.recipientCount,
      status: m.status,
      createdAt: m.createdAt.toISOString(),
      updatedAt: m.updatedAt.toISOString(),
      versionCount: m._count.versions,
      noteCount: m._count.notes,
      replyCount: m._count.replies,
      notes: m.notes.map((n) => ({
        ...n,
        createdAt: n.createdAt.toISOString(),
      })),
    })),
    leaveRequests: leaveRequests.map((lr) => ({
      ...lr,
      startDate: lr.startDate.toISOString(),
      endDate: lr.endDate.toISOString(),
      createdAt: lr.createdAt.toISOString(),
      mail: lr.mail
        ? {
            ...lr.mail,
            createdAt: lr.mail.createdAt.toISOString(),
          }
        : null,
    })),
    outgoingDelegation: outgoingDelegation
      ? {
          ...outgoingDelegation,
          createdAt: outgoingDelegation.createdAt.toISOString(),
        }
      : null,
    incomingDelegations: incomingDelegations.map((d) => ({
      ...d,
      createdAt: d.createdAt.toISOString(),
    })),
    teamNumbers,
    sharedReports: sharedReports.map((r) => ({
      ...r,
      reportDate: r.reportDate.toISOString().slice(0, 10),
      createdAt: r.createdAt.toISOString(),
    })),
    automations: automations.map((a) => ({
      ...a,
      nextRunAt: a.nextRunAt ? a.nextRunAt.toISOString() : null,
      lastRunAt: a.lastRunAt ? a.lastRunAt.toISOString() : null,
      configJson: (a.configJson as Record<string, unknown>) || {},
      createdAt: a.createdAt.toISOString(),
      updatedAt: a.updatedAt.toISOString(),
      runs: a.runs.map((r) => ({
        ...r,
        startedAt: r.startedAt.toISOString(),
        finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
      })),
    })),
    managerAlerts: managerAlerts.map((a) => ({
      id: a.id,
      mailId: a.mailId,
      replyId: a.replyId,
      alertType: a.alertType,
      message: a.message,
      isRead: a.isRead,
      readAt: a.readAt ? a.readAt.toISOString() : null,
      createdAt: a.createdAt.toISOString(),
      mailSubject: a.mail.subject,
    })),
  };
}
