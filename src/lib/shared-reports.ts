import { Role } from "@prisma/client";
import { forTenant } from "@/lib/tenant";
import { getDailyReport, getHrAnalytics, type AnalyticsScopeView } from "@/lib/analytics";
import { buildCsvDocument } from "@/lib/csv-export";

export type CsvExportTable =
  | "funnel"
  | "by_recipient_company"
  | "by_person"
  | "by_hour"
  | "announcements"
  | "daily_why_not_sent"
  | "daily_by_person"
  | "daily_by_company"
  | "daily_last_7_days";

export async function getAuthorizedSharedReport(input: {
  shareId: string;
  userId: string;
  userRole: Role;
  companyId: string | null;
}) {
  if (!input.companyId) {
    return { ok: false as const, status: 403, error: "Forbidden: missing company scope." };
  }

  if (
    input.userRole !== Role.HR &&
    input.userRole !== Role.MANAGER &&
    input.userRole !== Role.STAFF
  ) {
    return {
      ok: false as const,
      status: 403,
      error: "Forbidden: only company members can view shared reports.",
    };
  }

  const tenantDb = forTenant(input.companyId);
  const share = await tenantDb.reportShare.findUnique({
    where: { id: input.shareId },
    include: {
      createdBy: { select: { name: true, email: true } },
    },
  });

  if (!share) {
    return { ok: false as const, status: 404, error: "Shared report not found." };
  }

  const now = new Date();
  if (input.userRole !== Role.HR) {
    if (share.isRevoked) {
      return {
        ok: false as const,
        status: 403,
        error: "Forbidden: this report share was revoked by HR.",
      };
    }
    if (share.expiresAt && share.expiresAt < now) {
      return {
        ok: false as const,
        status: 403,
        error: "Forbidden: this shared report has expired.",
      };
    }
    if (input.userRole === Role.MANAGER && !share.shareWithManager) {
      return {
        ok: false as const,
        status: 403,
        error: "Forbidden: this report is not shared with managers.",
      };
    }
    if (input.userRole === Role.STAFF && !share.shareWithStaff) {
      return {
        ok: false as const,
        status: 403,
        error: "Forbidden: this report is not shared with staff.",
      };
    }
  }

  const dateStr = share.reportDate.toISOString().slice(0, 10);
  const reportData =
    share.reportType === "OVERVIEW"
      ? {
          kind: "OVERVIEW" as const,
          analytics: await getHrAnalytics(input.companyId, "ALL"),
        }
      : {
          kind: "DAILY" as const,
          daily: await getDailyReport(input.companyId, dateStr),
        };

  return {
    ok: true as const,
    share: {
      id: share.id,
      title: share.title,
      reportType: share.reportType,
      reportDate: dateStr,
      shareWithManager: share.shareWithManager,
      shareWithStaff: share.shareWithStaff,
      isRevoked: share.isRevoked,
      createdAt: share.createdAt.toISOString(),
      createdBy: share.createdBy,
    },
    ...reportData,
  };
}

export async function generateExportCsv(input: {
  companyId: string;
  table: CsvExportTable;
  date?: string | null;
  scope?: AnalyticsScopeView;
}): Promise<{ filename: string; csv: string }> {
  const scope = input.scope ?? "ALL";
  if (
    input.table === "daily_why_not_sent" ||
    input.table === "daily_by_person" ||
    input.table === "daily_by_company" ||
    input.table === "daily_last_7_days"
  ) {
    const daily = await getDailyReport(input.companyId, input.date);
    if (input.table === "daily_why_not_sent") {
      return {
        filename: `daily-why-not-sent-${daily.date}.csv`,
        csv: buildCsvDocument(
          ["Reason", "Status Key", "Mails", "Emails"],
          daily.whyNotSent.map((r) => [r.label, r.reasonKey, r.mails, r.emails]),
        ),
      };
    }
    if (input.table === "daily_by_person") {
      return {
        filename: `daily-by-person-${daily.date}.csv`,
        csv: buildCsvDocument(
          [
            "Name",
            "Email",
            "Role",
            "Mails Total",
            "Mails Approved",
            "Mails Rejected",
            "Mails Sent",
            "Mails Not Sent",
            "Emails Total",
            "Emails Sent",
            "Emails Not Sent",
          ],
          daily.byPerson.map((p) => [
            p.name,
            p.email,
            p.role,
            p.mailsTotal,
            p.mailsApproved,
            p.mailsRejected,
            p.mailsSent,
            p.mailsNotSent,
            p.emailsTotal,
            p.emailsSent,
            p.emailsNotSent,
          ]),
        ),
      };
    }
    if (input.table === "daily_by_company") {
      return {
        filename: `daily-by-company-${daily.date}.csv`,
        csv: buildCsvDocument(
          [
            "Recipient Company",
            "Mails",
            "Emails Total",
            "Emails Sent",
            "Emails Not Sent",
            "Replied",
            "Accepted",
            "Rejected",
          ],
          daily.byCompany.map((c) => [
            c.recipientCompany,
            c.mailsCount,
            c.emailsTotal,
            c.emailsSent,
            c.emailsNotSent,
            c.replied,
            c.accepted,
            c.rejected,
          ]),
        ),
      };
    }
    return {
      filename: `daily-last-7-days-${daily.date}.csv`,
      csv: buildCsvDocument(
        [
          "Date",
          "Mails Total",
          "Mails Approved",
          "Mails Rejected",
          "Mails Sent",
          "Mails Not Sent",
          "Emails Total",
          "Emails Sent",
          "Emails Not Sent",
        ],
        daily.last7Days.map((d) => [
          d.date,
          d.mailsTotal,
          d.mailsApproved,
          d.mailsRejected,
          d.mailsSent,
          d.mailsNotSent,
          d.emailsTotal,
          d.emailsSent,
          d.emailsNotSent,
        ]),
      ),
    };
  }

  const analytics = await getHrAnalytics(input.companyId, scope);
  if (input.table === "funnel") {
    return {
      filename: `delivery-funnel-${scope.toLowerCase()}.csv`,
      csv: buildCsvDocument(
        ["Stage", "Count", "Percent"],
        analytics.funnel.map((f) => [f.stage, f.count, `${f.pct}%`]),
      ),
    };
  }
  if (input.table === "by_recipient_company") {
    return {
      filename: `by-recipient-company-${scope.toLowerCase()}.csv`,
      csv: buildCsvDocument(
        [
          "Recipient Company",
          "Targeted",
          "Sent",
          "Received",
          "Bounced",
          "Opened",
          "Replied",
          "Accepted",
          "Rejected",
          "No Reply",
        ],
        analytics.byRecipientCompany.map((c) => [
          c.recipientCompany,
          c.totalRecipients,
          c.emailsSent,
          c.emailsReceived,
          c.bounced,
          c.opened,
          c.replied,
          c.accepted,
          c.rejected,
          c.noReply,
        ]),
      ),
    };
  }
  if (input.table === "by_person") {
    return {
      filename: `by-person-${scope.toLowerCase()}.csv`,
      csv: buildCsvDocument(
        [
          "Name",
          "Email",
          "Role",
          "Mails Total",
          "Mails Sent",
          "Emails Sent",
          "Emails Received",
          "Bounced",
          "Opened",
          "Replied",
          "Accepted",
          "Rejected",
          "No Reply",
        ],
        analytics.byPerson.map((p) => [
          p.name,
          p.email,
          p.role,
          p.mailsTotal,
          p.mailsSent,
          p.emailsSent,
          p.emailsReceived,
          p.bounced,
          p.opened,
          p.replied,
          p.accepted,
          p.rejected,
          p.noReply,
        ]),
      ),
    };
  }
  if (input.table === "announcements") {
    return {
      filename: `announcements-read-rate.csv`,
      csv: buildCsvDocument(
        ["Title", "Published At", "Read Count", "Read Rate %"],
        analytics.internalMetrics.announcements.items.map((a) => [
          a.title,
          a.publishedAt ?? "",
          a.readCount,
          `${a.readRatePct}%`,
        ]),
      ),
    };
  }
  return {
    filename: `by-hour-${scope.toLowerCase()}.csv`,
    csv: buildCsvDocument(
      ["Hour", "Mails Created", "Emails Sent", "Opened", "Replied", "Bounced"],
      analytics.byHour.map((h) => [
        h.label,
        h.mailsCount,
        h.emailsSent,
        h.opened,
        h.replied,
        h.bounced,
      ]),
    ),
  };
}
