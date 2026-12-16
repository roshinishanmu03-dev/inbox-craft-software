import { MailStatus, ReplyOutcome } from "@prisma/client";
import { forTenant } from "@/lib/tenant";

export async function getStaffNumbers(companyId: string, userId: string, userEmail: string) {
  const tenantDb = forTenant(companyId);

  const [statusGroups, received, acceptedByCustomers, rejectedByCustomers] = await Promise.all([
    tenantDb.mail.groupBy({
      by: ["status"],
      where: { authorId: userId },
      _count: { _all: true },
    }),
    tenantDb.recipient.count({
      where: {
        email: userEmail.toLowerCase(),
        mail: {
          companyId,
          status: MailStatus.SENT,
        },
      },
    }),
    tenantDb.recipient.count({
      where: {
        replyOutcome: ReplyOutcome.ACCEPTED,
        mail: {
          companyId,
          authorId: userId,
          scope: "EXTERNAL",
        },
      },
    }),
    tenantDb.recipient.count({
      where: {
        replyOutcome: ReplyOutcome.REJECTED,
        mail: {
          companyId,
          authorId: userId,
          scope: "EXTERNAL",
        },
      },
    }),
  ]);

  const counts = new Map<MailStatus, number>();
  for (const row of statusGroups) {
    counts.set(row.status, row._count._all);
  }

  const get = (status: MailStatus) => counts.get(status) ?? 0;

  return {
    drafts: get(MailStatus.DRAFT),
    submitted:
      get(MailStatus.WAITING_MANAGER) +
      get(MailStatus.WAITING_HR) +
      get(MailStatus.CHANGES_REQUESTED),
    approved: get(MailStatus.APPROVED) + get(MailStatus.QUEUED),
    rejected: get(MailStatus.REJECTED),
    sent: get(MailStatus.SENT),
    received,
    acceptedByCustomers,
    rejectedByCustomers,
  };
}

export async function getStaffWorkspaceData(companyId: string, userId: string, userEmail: string) {
  const tenantDb = forTenant(companyId);

  const [
    templates,
    mailTypeRules,
    colleagues,
    mails,
    leaveRequests,
    automations,
    numbers,
    sharedReports,
  ] = await Promise.all([
    tenantDb.template.findMany({
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        name: true,
        type: true,
        scope: true,
        subject: true,
        body: true,
      },
    }),
    tenantDb.mailTypeRule.findMany({
      orderBy: [{ level: "asc" }, { type: "asc" }],
      select: {
        id: true,
        type: true,
        level: true,
      },
    }),
    tenantDb.user.findMany({
      where: { status: "ACTIVE" },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
      },
    }),
    tenantDb.mail.findMany({
      where: { authorId: userId },
      orderBy: { updatedAt: "desc" },
      take: 100,
      select: {
        id: true,
        scope: true,
        type: true,
        purpose: true,
        tone: true,
        recipientCompany: true,
        contactName: true,
        keyPoints: true,
        subject: true,
        body: true,
        recipientCount: true,
        status: true,
        notSentReason: true,
        replyToAddress: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            versions: true,
            notes: true,
            replies: true,
          },
        },
        notes: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: {
            id: true,
            text: true,
            toRole: true,
            createdAt: true,
            author: { select: { name: true, role: true } },
          },
        },
      },
    }),
    tenantDb.leaveRequest.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        startDate: true,
        endDate: true,
        reason: true,
        status: true,
        decisionNote: true,
        mailId: true,
        createdAt: true,
        reviewedBy: { select: { name: true, role: true } },
      },
    }),
    tenantDb.automation.findMany({
      where: { createdById: userId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        roleScope: true,
        presetKey: true,
        triggerType: true,
        triggerSource: true,
        eventName: true,
        cronExpression: true,
        isActive: true,
        nextRunAt: true,
        lastRunAt: true,
        configJson: true,
        createdAt: true,
        updatedAt: true,
        template: { select: { id: true, name: true } },
        runs: {
          orderBy: { createdAt: "desc" },
          take: 10,
        },
      },
    }),
    getStaffNumbers(companyId, userId, userEmail),
    tenantDb.reportShare.findMany({
      where: {
        isRevoked: false,
        shareWithStaff: true,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        title: true,
        reportType: true,
        reportDate: true,
        createdAt: true,
      },
    }),
  ]);

  return {
    templates,
    mailTypeRules,
    colleagues,
    mails: mails.map((m) => ({
      ...m,
      createdAt: m.createdAt.toISOString(),
      updatedAt: m.updatedAt.toISOString(),
      latestNote: m.notes[0]
        ? {
            ...m.notes[0],
            createdAt: m.notes[0].createdAt.toISOString(),
          }
        : null,
    })),
    leaveRequests: leaveRequests.map((lr) => ({
      ...lr,
      startDate: lr.startDate.toISOString(),
      endDate: lr.endDate.toISOString(),
      createdAt: lr.createdAt.toISOString(),
    })),
    automations: automations.map((a) => ({
      ...a,
      nextRunAt: a.nextRunAt ? a.nextRunAt.toISOString() : null,
      lastRunAt: a.lastRunAt ? a.lastRunAt.toISOString() : null,
      createdAt: a.createdAt.toISOString(),
      updatedAt: a.updatedAt.toISOString(),
      runs: a.runs.map((r) => ({
        ...r,
        startedAt: r.startedAt.toISOString(),
        finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
      })),
    })),
    numbers,
    sharedReports: sharedReports.map((r) => ({
      ...r,
      reportDate: r.reportDate.toISOString().slice(0, 10),
      createdAt: r.createdAt.toISOString(),
    })),
  };
}
