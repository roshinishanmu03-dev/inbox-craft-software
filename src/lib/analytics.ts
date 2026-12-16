import { MailScope, MailStatus, Prisma, Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { forTenant } from "@/lib/tenant";
import { sendSystemEmail } from "@/lib/mailer";
import { recordAuditLog } from "@/lib/auth";

export type AnalyticsScopeView = "ALL" | "EXTERNAL" | "INTERNAL";

function toInt(v: unknown): number {
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v === "string") {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

export function normalizeTimezone(tz?: string | null): string {
  const candidate = tz?.trim() || "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate });
    return candidate;
  } catch {
    return "UTC";
  }
}

export function formatDateInTimezone(date: Date, timezone: string): string {
  const tz = normalizeTimezone(timezone);
  // en-CA formats reliably as YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function validateDateString(dateStr?: string | null, fallbackTz = "UTC"): string {
  if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const d = new Date(`${dateStr}T00:00:00Z`);
    if (!Number.isNaN(d.getTime())) {
      return dateStr;
    }
  }
  return formatDateInTimezone(new Date(), fallbackTz);
}

function shiftDateString(dateStr: string, deltaDays: number): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

export async function getCompanyTimezoneAndThreshold(companyId: string) {
  const tenantDb = forTenant(companyId);
  const settings = await tenantDb.companySettings.findFirst({
    select: {
      timezone: true,
      highVolumeAlertThreshold: true,
      dailySendCap: true,
    },
  });
  return {
    timezone: normalizeTimezone(settings?.timezone),
    highVolumeAlertThreshold: settings?.highVolumeAlertThreshold ?? 1000,
    dailySendCap: settings?.dailySendCap ?? 5000,
  };
}

export async function getHrAnalytics(
  companyId: string,
  scopeView: AnalyticsScopeView = "ALL",
  explicitTimezone?: string,
) {
  const cfg = explicitTimezone
    ? { timezone: normalizeTimezone(explicitTimezone) }
    : await getCompanyTimezoneAndThreshold(companyId);
  const tz = cfg.timezone;

  const scopeClause =
    scopeView === "ALL" ? Prisma.sql`1 = 1` : Prisma.sql`m."scope" = ${scopeView}::"MailScope"`;

  // 1. KPIs & Delivery Funnel (pure SQL aggregation)
  const kpiRows = await prisma.$queryRaw<
    Array<{
      total_targeted: bigint;
      emails_sent: bigint;
      emails_received: bigint;
      bounced: bigint;
      opened: bigint;
      clicked: bigint;
      replied: bigint;
      accepted: bigint;
      rejected: bigint;
      needs_follow_up: bigint;
      no_reply: bigint;
      suppressed: bigint;
      held_back: bigint;
      failed: bigint;
      complained: bigint;
    }>
  >`
    SELECT
      COUNT(*) AS total_targeted,
      COUNT(*) FILTER (WHERE r."deliveryStatus" IN ('SENT','DELIVERED','OPENED','CLICKED','TEST_SENT')) AS emails_sent,
      COUNT(*) FILTER (
        WHERE r."deliveryStatus" IN ('DELIVERED','OPENED','CLICKED')
           OR (m."scope" = 'INTERNAL' AND r."deliveryStatus" IN ('SENT','TEST_SENT'))
      ) AS emails_received,
      COUNT(*) FILTER (WHERE r."deliveryStatus" = 'BOUNCED') AS bounced,
      COUNT(*) FILTER (WHERE r."openedAt" IS NOT NULL OR r."deliveryStatus" IN ('OPENED','CLICKED')) AS opened,
      COUNT(*) FILTER (WHERE r."clickedAt" IS NOT NULL OR r."deliveryStatus" = 'CLICKED') AS clicked,
      COUNT(*) FILTER (WHERE r."hasReplied" = true) AS replied,
      COUNT(*) FILTER (WHERE r."replyOutcome" = 'ACCEPTED') AS accepted,
      COUNT(*) FILTER (WHERE r."replyOutcome" = 'REJECTED') AS rejected,
      COUNT(*) FILTER (WHERE r."replyOutcome" = 'NEEDS_FOLLOW_UP') AS needs_follow_up,
      COUNT(*) FILTER (
        WHERE r."hasReplied" = false
          AND r."deliveryStatus" IN ('SENT','DELIVERED','OPENED','CLICKED','TEST_SENT')
      ) AS no_reply,
      COUNT(*) FILTER (WHERE r."deliveryStatus" = 'SKIPPED_SUPPRESSED') AS suppressed,
      COUNT(*) FILTER (WHERE r."deliveryStatus" = 'HELD_BACK') AS held_back,
      COUNT(*) FILTER (WHERE r."deliveryStatus" = 'FAILED') AS failed,
      COUNT(*) FILTER (WHERE r."deliveryStatus" = 'COMPLAINED') AS complained
    FROM "Recipient" r
    INNER JOIN "Mail" m ON m."id" = r."mailId"
    WHERE r."companyId" = ${companyId}
      AND m."companyId" = ${companyId}
      AND ${scopeClause}
  `;

  const k = kpiRows[0];
  const kpis = {
    totalTargeted: toInt(k?.total_targeted),
    emailsSent: toInt(k?.emails_sent),
    emailsReceived: toInt(k?.emails_received),
    bounced: toInt(k?.bounced),
    opened: toInt(k?.opened),
    clicked: toInt(k?.clicked),
    replied: toInt(k?.replied),
    accepted: toInt(k?.accepted),
    rejected: toInt(k?.rejected),
    needsFollowUp: toInt(k?.needs_follow_up),
    noReply: toInt(k?.no_reply),
    suppressed: toInt(k?.suppressed),
    heldBack: toInt(k?.held_back),
    failed: toInt(k?.failed),
    complained: toInt(k?.complained),
  };

  const funnel = [
    { stage: "Targeted", count: kpis.totalTargeted, pct: 100 },
    {
      stage: "Sent",
      count: kpis.emailsSent,
      pct: kpis.totalTargeted > 0 ? Math.round((kpis.emailsSent / kpis.totalTargeted) * 100) : 0,
    },
    {
      stage: "Received / Delivered",
      count: kpis.emailsReceived,
      pct: kpis.emailsSent > 0 ? Math.round((kpis.emailsReceived / kpis.emailsSent) * 100) : 0,
    },
    {
      stage: "Opened",
      count: kpis.opened,
      pct: kpis.emailsSent > 0 ? Math.round((kpis.opened / kpis.emailsSent) * 100) : 0,
    },
    {
      stage: "Replied",
      count: kpis.replied,
      pct: kpis.emailsSent > 0 ? Math.round((kpis.replied / kpis.emailsSent) * 100) : 0,
    },
    {
      stage: "Accepted",
      count: kpis.accepted,
      pct: kpis.emailsSent > 0 ? Math.round((kpis.accepted / kpis.emailsSent) * 100) : 0,
    },
  ];

  // 2. By Recipient Company (SQL GROUP BY)
  const companyRows = await prisma.$queryRaw<
    Array<{
      recipient_company: string;
      total_recipients: bigint;
      emails_sent: bigint;
      emails_received: bigint;
      bounced: bigint;
      opened: bigint;
      replied: bigint;
      accepted: bigint;
      rejected: bigint;
      no_reply: bigint;
    }>
  >`
    SELECT
      COALESCE(NULLIF(TRIM(r."company"), ''), 'Unspecified') AS recipient_company,
      COUNT(*) AS total_recipients,
      COUNT(*) FILTER (WHERE r."deliveryStatus" IN ('SENT','DELIVERED','OPENED','CLICKED','TEST_SENT')) AS emails_sent,
      COUNT(*) FILTER (
        WHERE r."deliveryStatus" IN ('DELIVERED','OPENED','CLICKED')
           OR (m."scope" = 'INTERNAL' AND r."deliveryStatus" IN ('SENT','TEST_SENT'))
      ) AS emails_received,
      COUNT(*) FILTER (WHERE r."deliveryStatus" = 'BOUNCED') AS bounced,
      COUNT(*) FILTER (WHERE r."openedAt" IS NOT NULL OR r."deliveryStatus" IN ('OPENED','CLICKED')) AS opened,
      COUNT(*) FILTER (WHERE r."hasReplied" = true) AS replied,
      COUNT(*) FILTER (WHERE r."replyOutcome" = 'ACCEPTED') AS accepted,
      COUNT(*) FILTER (WHERE r."replyOutcome" = 'REJECTED') AS rejected,
      COUNT(*) FILTER (
        WHERE r."hasReplied" = false
          AND r."deliveryStatus" IN ('SENT','DELIVERED','OPENED','CLICKED','TEST_SENT')
      ) AS no_reply
    FROM "Recipient" r
    INNER JOIN "Mail" m ON m."id" = r."mailId"
    WHERE r."companyId" = ${companyId}
      AND m."companyId" = ${companyId}
      AND ${scopeClause}
    GROUP BY recipient_company
    ORDER BY emails_sent DESC, total_recipients DESC, recipient_company ASC
    LIMIT 50
  `;

  // 3. By Person (Authors in company, SQL GROUP BY)
  const personRows = await prisma.$queryRaw<
    Array<{
      user_id: string;
      name: string;
      email: string;
      role: string;
      mails_total: bigint;
      mails_sent: bigint;
      emails_sent: bigint;
      emails_received: bigint;
      bounced: bigint;
      opened: bigint;
      replied: bigint;
      accepted: bigint;
      rejected: bigint;
      no_reply: bigint;
    }>
  >`
    WITH mail_agg AS (
      SELECT
        m."authorId" AS author_id,
        COUNT(*) AS mails_total,
        COUNT(*) FILTER (WHERE m."status" = 'SENT') AS mails_sent
      FROM "Mail" m
      WHERE m."companyId" = ${companyId} AND ${scopeClause}
      GROUP BY m."authorId"
    ),
    rec_agg AS (
      SELECT
        m."authorId" AS author_id,
        COUNT(*) FILTER (WHERE r."deliveryStatus" IN ('SENT','DELIVERED','OPENED','CLICKED','TEST_SENT')) AS emails_sent,
        COUNT(*) FILTER (
          WHERE r."deliveryStatus" IN ('DELIVERED','OPENED','CLICKED')
             OR (m."scope" = 'INTERNAL' AND r."deliveryStatus" IN ('SENT','TEST_SENT'))
        ) AS emails_received,
        COUNT(*) FILTER (WHERE r."deliveryStatus" = 'BOUNCED') AS bounced,
        COUNT(*) FILTER (WHERE r."openedAt" IS NOT NULL OR r."deliveryStatus" IN ('OPENED','CLICKED')) AS opened,
        COUNT(*) FILTER (WHERE r."hasReplied" = true) AS replied,
        COUNT(*) FILTER (WHERE r."replyOutcome" = 'ACCEPTED') AS accepted,
        COUNT(*) FILTER (WHERE r."replyOutcome" = 'REJECTED') AS rejected,
        COUNT(*) FILTER (
          WHERE r."hasReplied" = false
            AND r."deliveryStatus" IN ('SENT','DELIVERED','OPENED','CLICKED','TEST_SENT')
        ) AS no_reply
      FROM "Recipient" r
      INNER JOIN "Mail" m ON m."id" = r."mailId"
      WHERE r."companyId" = ${companyId} AND m."companyId" = ${companyId} AND ${scopeClause}
      GROUP BY m."authorId"
    )
    SELECT
      u."id" AS user_id,
      u."name" AS name,
      u."email" AS email,
      u."role"::text AS role,
      COALESCE(ma.mails_total, 0) AS mails_total,
      COALESCE(ma.mails_sent, 0) AS mails_sent,
      COALESCE(ra.emails_sent, 0) AS emails_sent,
      COALESCE(ra.emails_received, 0) AS emails_received,
      COALESCE(ra.bounced, 0) AS bounced,
      COALESCE(ra.opened, 0) AS opened,
      COALESCE(ra.replied, 0) AS replied,
      COALESCE(ra.accepted, 0) AS accepted,
      COALESCE(ra.rejected, 0) AS rejected,
      COALESCE(ra.no_reply, 0) AS no_reply
    FROM "User" u
    LEFT JOIN mail_agg ma ON ma.author_id = u."id"
    LEFT JOIN rec_agg ra ON ra.author_id = u."id"
    WHERE u."companyId" = ${companyId}
    ORDER BY emails_sent DESC, mails_total DESC, u."name" ASC
  `;

  // 4. By Hour (00-23 in company timezone)
  const hourRows = await prisma.$queryRaw<
    Array<{
      hour: number;
      mails_count: bigint;
      emails_sent: bigint;
      bounced: bigint;
      opened: bigint;
      replied: bigint;
    }>
  >`
    WITH mail_hours AS (
      SELECT
        EXTRACT(HOUR FROM (m."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz})::int AS hr,
        COUNT(*) AS mails_count
      FROM "Mail" m
      WHERE m."companyId" = ${companyId} AND ${scopeClause}
      GROUP BY hr
    ),
    rec_hours AS (
      SELECT
        EXTRACT(HOUR FROM (r."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz})::int AS hr,
        COUNT(*) FILTER (WHERE r."deliveryStatus" IN ('SENT','DELIVERED','OPENED','CLICKED','TEST_SENT')) AS emails_sent,
        COUNT(*) FILTER (WHERE r."deliveryStatus" = 'BOUNCED') AS bounced,
        COUNT(*) FILTER (WHERE r."openedAt" IS NOT NULL OR r."deliveryStatus" IN ('OPENED','CLICKED')) AS opened,
        COUNT(*) FILTER (WHERE r."hasReplied" = true) AS replied
      FROM "Recipient" r
      INNER JOIN "Mail" m ON m."id" = r."mailId"
      WHERE r."companyId" = ${companyId} AND m."companyId" = ${companyId} AND ${scopeClause}
      GROUP BY hr
    )
    SELECT
      gs.hr AS hour,
      COALESCE(mh.mails_count, 0) AS mails_count,
      COALESCE(rh.emails_sent, 0) AS emails_sent,
      COALESCE(rh.bounced, 0) AS bounced,
      COALESCE(rh.opened, 0) AS opened,
      COALESCE(rh.replied, 0) AS replied
    FROM generate_series(0, 23) AS gs(hr)
    LEFT JOIN mail_hours mh ON mh.hr = gs.hr
    LEFT JOIN rec_hours rh ON rh.hr = gs.hr
    ORDER BY gs.hr ASC
  `;

  // 5. Internal metrics: Leave counts & Announcements read rate (SQL aggregate)
  const [leaveRows, announcementSummaryRows, announcementDetailRows] = await Promise.all([
    prisma.$queryRaw<Array<{ status: string; cnt: bigint }>>`
      SELECT "status", COUNT(*) AS cnt
      FROM "LeaveRequest"
      WHERE "companyId" = ${companyId}
      GROUP BY "status"
    `,
    prisma.$queryRaw<
      Array<{
        published_announcements: bigint;
        active_users: bigint;
        unique_reads: bigint;
      }>
    >`
      SELECT
        (SELECT COUNT(*) FROM "Announcement" WHERE "companyId" = ${companyId} AND "publishedAt" IS NOT NULL) AS published_announcements,
        (SELECT COUNT(*) FROM "User" WHERE "companyId" = ${companyId} AND "status" = 'ACTIVE') AS active_users,
        (
          SELECT COUNT(*)
          FROM "AnnouncementRead" ar
          INNER JOIN "Announcement" a ON a."id" = ar."announcementId"
          WHERE ar."companyId" = ${companyId}
            AND a."companyId" = ${companyId}
            AND a."publishedAt" IS NOT NULL
        ) AS unique_reads
    `,
    prisma.$queryRaw<
      Array<{
        id: string;
        title: string;
        published_at: Date | null;
        read_count: bigint;
      }>
    >`
      SELECT
        a."id",
        a."title",
        a."publishedAt" AS published_at,
        COUNT(ar."id") AS read_count
      FROM "Announcement" a
      LEFT JOIN "AnnouncementRead" ar
        ON ar."announcementId" = a."id" AND ar."companyId" = ${companyId}
      WHERE a."companyId" = ${companyId} AND a."publishedAt" IS NOT NULL
      GROUP BY a."id", a."title", a."publishedAt"
      ORDER BY a."publishedAt" DESC
      LIMIT 25
    `,
  ]);

  const leaveMap = new Map<string, number>();
  let leaveTotal = 0;
  for (const row of leaveRows) {
    const c = toInt(row.cnt);
    leaveMap.set(row.status, c);
    leaveTotal += c;
  }

  const annSummary = announcementSummaryRows[0];
  const publishedAnnouncements = toInt(annSummary?.published_announcements);
  const activeUsers = toInt(annSummary?.active_users);
  const totalReads = toInt(annSummary?.unique_reads);
  const totalPossibleReads = publishedAnnouncements * activeUsers;
  const readRatePct =
    totalPossibleReads > 0 ? Math.round((totalReads / totalPossibleReads) * 100) : 0;

  return {
    scopeView,
    timezone: tz,
    kpis,
    funnel,
    byRecipientCompany: companyRows.map((row) => ({
      recipientCompany: row.recipient_company,
      totalRecipients: toInt(row.total_recipients),
      emailsSent: toInt(row.emails_sent),
      emailsReceived: toInt(row.emails_received),
      bounced: toInt(row.bounced),
      opened: toInt(row.opened),
      replied: toInt(row.replied),
      accepted: toInt(row.accepted),
      rejected: toInt(row.rejected),
      noReply: toInt(row.no_reply),
    })),
    byPerson: personRows.map((row) => ({
      userId: row.user_id,
      name: row.name,
      email: row.email,
      role: row.role,
      mailsTotal: toInt(row.mails_total),
      mailsSent: toInt(row.mails_sent),
      emailsSent: toInt(row.emails_sent),
      emailsReceived: toInt(row.emails_received),
      bounced: toInt(row.bounced),
      opened: toInt(row.opened),
      replied: toInt(row.replied),
      accepted: toInt(row.accepted),
      rejected: toInt(row.rejected),
      noReply: toInt(row.no_reply),
    })),
    byHour: hourRows.map((row) => ({
      hour: row.hour,
      label: `${String(row.hour).padStart(2, "0")}:00`,
      mailsCount: toInt(row.mails_count),
      emailsSent: toInt(row.emails_sent),
      bounced: toInt(row.bounced),
      opened: toInt(row.opened),
      replied: toInt(row.replied),
    })),
    internalMetrics: {
      leaves: {
        total: leaveTotal,
        pending: leaveMap.get("PENDING") ?? 0,
        approved: leaveMap.get("APPROVED") ?? 0,
        rejected: leaveMap.get("REJECTED") ?? 0,
      },
      announcements: {
        publishedCount: publishedAnnouncements,
        activeEmployees: activeUsers,
        totalReads,
        totalPossibleReads,
        readRatePct,
        items: announcementDetailRows.map((a) => ({
          id: a.id,
          title: a.title,
          publishedAt: a.published_at ? a.published_at.toISOString() : null,
          readCount: toInt(a.read_count),
          readRatePct: activeUsers > 0 ? Math.round((toInt(a.read_count) / activeUsers) * 100) : 0,
        })),
      },
    },
  };
}

export async function getDailyReport(
  companyId: string,
  requestedDate?: string | null,
  explicitSettings?: { timezone: string; highVolumeAlertThreshold: number },
) {
  const cfg = explicitSettings ?? (await getCompanyTimezoneAndThreshold(companyId));
  const tz = normalizeTimezone(cfg.timezone);
  const dateStr = validateDateString(requestedDate, tz);
  const nextDateStr = shiftDateString(dateStr, 1);
  const sevenDayStartStr = shiftDateString(dateStr, -6);

  // Convert local YYYY-MM-DD bounds to UTC timestamps matching Prisma's UTC TIMESTAMP(3)
  const bounds = await prisma.$queryRaw<
    Array<{ start_utc: Date; end_utc: Date; week_start_utc: Date }>
  >`
    SELECT
      ((${dateStr}::timestamp AT TIME ZONE ${tz}) AT TIME ZONE 'UTC') AS start_utc,
      ((${nextDateStr}::timestamp AT TIME ZONE ${tz}) AT TIME ZONE 'UTC') AS end_utc,
      ((${sevenDayStartStr}::timestamp AT TIME ZONE ${tz}) AT TIME ZONE 'UTC') AS week_start_utc
  `;

  const startUtc = bounds[0]!.start_utc;
  const endUtc = bounds[0]!.end_utc;
  const weekStartUtc = bounds[0]!.week_start_utc;

  // 1. Mail & Email status aggregates for the chosen day (pure SQL)
  const [mailSummaryRows, recSummaryRows, personRows, companyRows, last7DaysRows] =
    await Promise.all([
      prisma.$queryRaw<
        Array<{
          status: MailStatus;
          mails_count: bigint;
          emails_sum: bigint;
        }>
      >`
        SELECT
          m."status",
          COUNT(*) AS mails_count,
          COALESCE(SUM(m."recipientCount"), 0) AS emails_sum
        FROM "Mail" m
        WHERE m."companyId" = ${companyId}
          AND m."createdAt" >= (${startUtc}::timestamptz AT TIME ZONE 'UTC')
          AND m."createdAt" < (${endUtc}::timestamptz AT TIME ZONE 'UTC')
        GROUP BY m."status"
      `,
      prisma.$queryRaw<
        Array<{
          total_recipients: bigint;
          sent_emails: bigint;
          not_sent_emails: bigint;
          delivered_emails: bigint;
          bounced_emails: bigint;
        }>
      >`
        SELECT
          COUNT(*) AS total_recipients,
          COUNT(*) FILTER (WHERE r."deliveryStatus" IN ('SENT','DELIVERED','OPENED','CLICKED','TEST_SENT')) AS sent_emails,
          COUNT(*) FILTER (WHERE r."deliveryStatus" NOT IN ('SENT','DELIVERED','OPENED','CLICKED','TEST_SENT')) AS not_sent_emails,
          COUNT(*) FILTER (WHERE r."deliveryStatus" IN ('DELIVERED','OPENED','CLICKED')) AS delivered_emails,
          COUNT(*) FILTER (WHERE r."deliveryStatus" = 'BOUNCED') AS bounced_emails
        FROM "Recipient" r
        INNER JOIN "Mail" m ON m."id" = r."mailId"
        WHERE r."companyId" = ${companyId}
          AND m."companyId" = ${companyId}
          AND m."createdAt" >= (${startUtc}::timestamptz AT TIME ZONE 'UTC')
          AND m."createdAt" < (${endUtc}::timestamptz AT TIME ZONE 'UTC')
      `,
      prisma.$queryRaw<
        Array<{
          user_id: string;
          name: string;
          email: string;
          role: string;
          mails_total: bigint;
          mails_approved: bigint;
          mails_rejected: bigint;
          mails_sent: bigint;
          mails_not_sent: bigint;
          emails_total: bigint;
          emails_sent: bigint;
          emails_not_sent: bigint;
        }>
      >`
        SELECT
          u."id" AS user_id,
          u."name",
          u."email",
          u."role"::text AS role,
          COUNT(*) AS mails_total,
          COUNT(*) FILTER (WHERE m."status" IN ('APPROVED','QUEUED','SENT')) AS mails_approved,
          COUNT(*) FILTER (WHERE m."status" = 'REJECTED') AS mails_rejected,
          COUNT(*) FILTER (WHERE m."status" = 'SENT') AS mails_sent,
          COUNT(*) FILTER (WHERE m."status" != 'SENT') AS mails_not_sent,
          COALESCE(SUM(m."recipientCount"), 0) AS emails_total,
          COALESCE(SUM(m."recipientCount") FILTER (WHERE m."status" = 'SENT'), 0) AS emails_sent,
          COALESCE(SUM(m."recipientCount") FILTER (WHERE m."status" != 'SENT'), 0) AS emails_not_sent
        FROM "Mail" m
        INNER JOIN "User" u ON u."id" = m."authorId"
        WHERE m."companyId" = ${companyId}
          AND u."companyId" = ${companyId}
          AND m."createdAt" >= (${startUtc}::timestamptz AT TIME ZONE 'UTC')
          AND m."createdAt" < (${endUtc}::timestamptz AT TIME ZONE 'UTC')
        GROUP BY u."id", u."name", u."email", u."role"
        ORDER BY mails_total DESC, emails_total DESC, u."name" ASC
      `,
      prisma.$queryRaw<
        Array<{
          recipient_company: string;
          mails_count: bigint;
          emails_total: bigint;
          emails_sent: bigint;
          emails_not_sent: bigint;
          replied: bigint;
          accepted: bigint;
          rejected: bigint;
        }>
      >`
        SELECT
          COALESCE(NULLIF(TRIM(r."company"), ''), 'Unspecified') AS recipient_company,
          COUNT(DISTINCT m."id") AS mails_count,
          COUNT(*) AS emails_total,
          COUNT(*) FILTER (WHERE r."deliveryStatus" IN ('SENT','DELIVERED','OPENED','CLICKED','TEST_SENT')) AS emails_sent,
          COUNT(*) FILTER (WHERE r."deliveryStatus" NOT IN ('SENT','DELIVERED','OPENED','CLICKED','TEST_SENT')) AS emails_not_sent,
          COUNT(*) FILTER (WHERE r."hasReplied" = true) AS replied,
          COUNT(*) FILTER (WHERE r."replyOutcome" = 'ACCEPTED') AS accepted,
          COUNT(*) FILTER (WHERE r."replyOutcome" = 'REJECTED') AS rejected
        FROM "Recipient" r
        INNER JOIN "Mail" m ON m."id" = r."mailId"
        WHERE r."companyId" = ${companyId}
          AND m."companyId" = ${companyId}
          AND m."createdAt" >= (${startUtc}::timestamptz AT TIME ZONE 'UTC')
          AND m."createdAt" < (${endUtc}::timestamptz AT TIME ZONE 'UTC')
        GROUP BY recipient_company
        ORDER BY emails_total DESC, recipient_company ASC
        LIMIT 50
      `,
      prisma.$queryRaw<
        Array<{
          day_str: string;
          mails_total: bigint;
          mails_approved: bigint;
          mails_rejected: bigint;
          mails_sent: bigint;
          mails_not_sent: bigint;
          emails_total: bigint;
          emails_sent: bigint;
          emails_not_sent: bigint;
        }>
      >`
        WITH days AS (
          SELECT TO_CHAR(d::date, 'YYYY-MM-DD') AS day_str
          FROM generate_series(${sevenDayStartStr}::date, ${dateStr}::date, INTERVAL '1 day') AS d
        ),
        daily_agg AS (
          SELECT
            TO_CHAR(((m."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz})::date, 'YYYY-MM-DD') AS day_str,
            COUNT(*) AS mails_total,
            COUNT(*) FILTER (WHERE m."status" IN ('APPROVED','QUEUED','SENT')) AS mails_approved,
            COUNT(*) FILTER (WHERE m."status" = 'REJECTED') AS mails_rejected,
            COUNT(*) FILTER (WHERE m."status" = 'SENT') AS mails_sent,
            COUNT(*) FILTER (WHERE m."status" != 'SENT') AS mails_not_sent,
            COALESCE(SUM(m."recipientCount"), 0) AS emails_total,
            COALESCE(SUM(m."recipientCount") FILTER (WHERE m."status" = 'SENT'), 0) AS emails_sent,
            COALESCE(SUM(m."recipientCount") FILTER (WHERE m."status" != 'SENT'), 0) AS emails_not_sent
          FROM "Mail" m
          WHERE m."companyId" = ${companyId}
            AND m."createdAt" >= (${weekStartUtc}::timestamptz AT TIME ZONE 'UTC')
            AND m."createdAt" < (${endUtc}::timestamptz AT TIME ZONE 'UTC')
          GROUP BY day_str
        )
        SELECT
          days.day_str,
          COALESCE(da.mails_total, 0) AS mails_total,
          COALESCE(da.mails_approved, 0) AS mails_approved,
          COALESCE(da.mails_rejected, 0) AS mails_rejected,
          COALESCE(da.mails_sent, 0) AS mails_sent,
          COALESCE(da.mails_not_sent, 0) AS mails_not_sent,
          COALESCE(da.emails_total, 0) AS emails_total,
          COALESCE(da.emails_sent, 0) AS emails_sent,
          COALESCE(da.emails_not_sent, 0) AS emails_not_sent
        FROM days
        LEFT JOIN daily_agg da ON da.day_str = days.day_str
        ORDER BY days.day_str ASC
      `,
    ]);

  const byStatus = new Map<MailStatus, { mails: number; emails: number }>();
  for (const row of mailSummaryRows) {
    byStatus.set(row.status, {
      mails: toInt(row.mails_count),
      emails: toInt(row.emails_sum),
    });
  }

  const getSt = (status: MailStatus) => byStatus.get(status) ?? { mails: 0, emails: 0 };
  const totalMails = mailSummaryRows.reduce((acc, r) => acc + toInt(r.mails_count), 0);
  const totalMailEmails = mailSummaryRows.reduce((acc, r) => acc + toInt(r.emails_sum), 0);

  const approvedMails =
    getSt(MailStatus.APPROVED).mails +
    getSt(MailStatus.QUEUED).mails +
    getSt(MailStatus.SENT).mails;
  const approvedEmails =
    getSt(MailStatus.APPROVED).emails +
    getSt(MailStatus.QUEUED).emails +
    getSt(MailStatus.SENT).emails;
  const rejectedMails = getSt(MailStatus.REJECTED).mails;
  const rejectedEmails = getSt(MailStatus.REJECTED).emails;
  const sentMails = getSt(MailStatus.SENT).mails;
  const notSentMails = totalMails - sentMails;

  const rec = recSummaryRows[0];
  const recTotal = toInt(rec?.total_recipients);
  const emailsSent = recTotal > 0 ? toInt(rec?.sent_emails) : getSt(MailStatus.SENT).emails;
  const emailsTotal = Math.max(totalMailEmails, recTotal);
  const emailsNotSent = Math.max(0, emailsTotal - emailsSent);

  const whyNotSent = [
    { reasonKey: "DRAFT", label: "Draft", ...getSt(MailStatus.DRAFT) },
    {
      reasonKey: "WAITING_MANAGER",
      label: "Waiting for manager",
      ...getSt(MailStatus.WAITING_MANAGER),
    },
    { reasonKey: "WAITING_HR", label: "Waiting for HR", ...getSt(MailStatus.WAITING_HR) },
    {
      reasonKey: "CHANGES_REQUESTED",
      label: "Changes requested",
      ...getSt(MailStatus.CHANGES_REQUESTED),
    },
    { reasonKey: "REJECTED", label: "Rejected", ...getSt(MailStatus.REJECTED) },
    {
      reasonKey: "QUEUED_OR_APPROVED",
      label: "Approved / Queued (awaiting delivery)",
      mails: getSt(MailStatus.APPROVED).mails + getSt(MailStatus.QUEUED).mails,
      emails: getSt(MailStatus.APPROVED).emails + getSt(MailStatus.QUEUED).emails,
    },
    {
      reasonKey: "FAILED",
      label: "Delivery failed / Held back / Suppressed",
      ...getSt(MailStatus.FAILED),
    },
  ];

  const threshold = cfg.highVolumeAlertThreshold;
  const volumeAlert = {
    threshold,
    totalEmails: emailsTotal,
    sentEmails: emailsSent,
    triggered: emailsTotal >= threshold,
  };

  return {
    date: dateStr,
    timezone: tz,
    summary: {
      totalMails,
      approvedMails,
      rejectedMails,
      sentMails,
      notSentMails,
      totalEmails: emailsTotal,
      approvedEmails,
      rejectedEmails,
      sentEmails: emailsSent,
      notSentEmails: emailsNotSent,
      deliveredEmails: toInt(rec?.delivered_emails),
      bouncedEmails: toInt(rec?.bounced_emails),
    },
    whyNotSent,
    volumeAlert,
    byPerson: personRows.map((p) => ({
      userId: p.user_id,
      name: p.name,
      email: p.email,
      role: p.role,
      mailsTotal: toInt(p.mails_total),
      mailsApproved: toInt(p.mails_approved),
      mailsRejected: toInt(p.mails_rejected),
      mailsSent: toInt(p.mails_sent),
      mailsNotSent: toInt(p.mails_not_sent),
      emailsTotal: toInt(p.emails_total),
      emailsSent: toInt(p.emails_sent),
      emailsNotSent: toInt(p.emails_not_sent),
    })),
    byCompany: companyRows.map((c) => ({
      recipientCompany: c.recipient_company,
      mailsCount: toInt(c.mails_count),
      emailsTotal: toInt(c.emails_total),
      emailsSent: toInt(c.emails_sent),
      emailsNotSent: toInt(c.emails_not_sent),
      replied: toInt(c.replied),
      accepted: toInt(c.accepted),
      rejected: toInt(c.rejected),
    })),
    last7Days: last7DaysRows.map((d) => ({
      date: d.day_str,
      mailsTotal: toInt(d.mails_total),
      mailsApproved: toInt(d.mails_approved),
      mailsRejected: toInt(d.mails_rejected),
      mailsSent: toInt(d.mails_sent),
      mailsNotSent: toInt(d.mails_not_sent),
      emailsTotal: toInt(d.emails_total),
      emailsSent: toInt(d.emails_sent),
      emailsNotSent: toInt(d.emails_not_sent),
    })),
  };
}

export async function getDailyReportMails(input: {
  companyId: string;
  date?: string | null;
  status?: string | null;
  authorId?: string | null;
  recipientCompany?: string | null;
  scope?: string | null;
  page?: number;
  limit?: number;
}) {
  const cfg = await getCompanyTimezoneAndThreshold(input.companyId);
  const tz = cfg.timezone;

  const limit = Math.min(Math.max(input.limit ?? 50, 1), 100);
  const page = Math.max(input.page ?? 1, 1);
  const skip = (page - 1) * limit;

  const where: Prisma.MailWhereInput = {
    companyId: input.companyId,
  };

  if (input.date) {
    const dateStr = validateDateString(input.date, tz);
    const nextDateStr = shiftDateString(dateStr, 1);
    const bounds = await prisma.$queryRaw<Array<{ start_utc: Date; end_utc: Date }>>`
      SELECT
        ((${dateStr}::timestamp AT TIME ZONE ${tz}) AT TIME ZONE 'UTC') AS start_utc,
        ((${nextDateStr}::timestamp AT TIME ZONE ${tz}) AT TIME ZONE 'UTC') AS end_utc
    `;
    where.createdAt = { gte: bounds[0]!.start_utc, lt: bounds[0]!.end_utc };
  }

  if (input.status === "QUEUED_OR_APPROVED") {
    where.status = { in: [MailStatus.APPROVED, MailStatus.QUEUED] };
  } else if (input.status === "NOT_SENT") {
    where.status = { not: MailStatus.SENT };
  } else if (input.status && Object.values(MailStatus).includes(input.status as MailStatus)) {
    where.status = input.status as MailStatus;
  }

  if (input.authorId) {
    where.authorId = input.authorId;
  }

  if (input.scope && (input.scope === MailScope.INTERNAL || input.scope === MailScope.EXTERNAL)) {
    where.scope = input.scope;
  }

  if (input.recipientCompany) {
    if (input.recipientCompany === "Unspecified") {
      where.recipients = {
        some: { companyId: input.companyId, OR: [{ company: null }, { company: "" }] },
      };
    } else {
      where.recipients = {
        some: { companyId: input.companyId, company: input.recipientCompany },
      };
    }
  }

  const tenantDb = forTenant(input.companyId);
  const [total, items] = await Promise.all([
    tenantDb.mail.count({ where }),
    tenantDb.mail.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
      select: {
        id: true,
        subject: true,
        scope: true,
        type: true,
        status: true,
        recipientCount: true,
        notSentReason: true,
        createdAt: true,
        author: { select: { id: true, name: true, email: true, role: true } },
        _count: { select: { replies: true } },
      },
    }),
  ]);

  return {
    date: input.date || "ALL",
    page,
    limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    items: items.map((m) => ({
      id: m.id,
      subject: m.subject,
      scope: m.scope,
      type: m.type,
      status: m.status,
      recipientCount: m.recipientCount,
      notSentReason: m.notSentReason,
      createdAt: m.createdAt.toISOString(),
      author: m.author,
      replyCount: m._count.replies,
    })),
  };
}

export async function sendWeeklySummaryToHr(companyId: string, actorId?: string | null) {
  const tenantDb = forTenant(companyId);
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { name: true },
  });
  if (!company) return { sentCount: 0 };

  const cfg = await getCompanyTimezoneAndThreshold(companyId);
  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  const [weekMails, weekRecipients, analytics, hrUsers] = await Promise.all([
    prisma.$queryRaw<
      Array<{
        total_mails: bigint;
        sent_mails: bigint;
        approved_mails: bigint;
        rejected_mails: bigint;
        not_sent_mails: bigint;
      }>
    >`
      SELECT
        COUNT(*) AS total_mails,
        COUNT(*) FILTER (WHERE "status" = 'SENT') AS sent_mails,
        COUNT(*) FILTER (WHERE "status" IN ('APPROVED','QUEUED','SENT')) AS approved_mails,
        COUNT(*) FILTER (WHERE "status" = 'REJECTED') AS rejected_mails,
        COUNT(*) FILTER (WHERE "status" != 'SENT') AS not_sent_mails
      FROM "Mail"
      WHERE "companyId" = ${companyId}
        AND "createdAt" >= (${sevenDaysAgo}::timestamptz AT TIME ZONE 'UTC')
    `,
    prisma.$queryRaw<
      Array<{
        emails_sent: bigint;
        bounced: bigint;
        opened: bigint;
        replied: bigint;
        accepted: bigint;
        rejected: bigint;
      }>
    >`
      SELECT
        COUNT(*) FILTER (WHERE r."deliveryStatus" IN ('SENT','DELIVERED','OPENED','CLICKED','TEST_SENT')) AS emails_sent,
        COUNT(*) FILTER (WHERE r."deliveryStatus" = 'BOUNCED') AS bounced,
        COUNT(*) FILTER (WHERE r."openedAt" IS NOT NULL OR r."deliveryStatus" IN ('OPENED','CLICKED')) AS opened,
        COUNT(*) FILTER (WHERE r."hasReplied" = true) AS replied,
        COUNT(*) FILTER (WHERE r."replyOutcome" = 'ACCEPTED') AS accepted,
        COUNT(*) FILTER (WHERE r."replyOutcome" = 'REJECTED') AS rejected
      FROM "Recipient" r
      WHERE r."companyId" = ${companyId}
        AND r."createdAt" >= (${sevenDaysAgo}::timestamptz AT TIME ZONE 'UTC')
    `,
    getHrAnalytics(companyId, "ALL", cfg.timezone),
    tenantDb.user.findMany({
      where: { role: Role.HR, status: UserStatus.ACTIVE },
      select: { email: true, name: true },
    }),
  ]);

  const wm = weekMails[0];
  const wr = weekRecipients[0];

  const summary = {
    mailsTotal: toInt(wm?.total_mails),
    mailsApproved: toInt(wm?.approved_mails),
    mailsSent: toInt(wm?.sent_mails),
    mailsRejected: toInt(wm?.rejected_mails),
    mailsNotSent: toInt(wm?.not_sent_mails),
    emailsSent: toInt(wr?.emails_sent),
    bounced: toInt(wr?.bounced),
    opened: toInt(wr?.opened),
    replied: toInt(wr?.replied),
    accepted: toInt(wr?.accepted),
    rejected: toInt(wr?.rejected),
    leavesTotal: analytics.internalMetrics.leaves.total,
    announcementReadRatePct: analytics.internalMetrics.announcements.readRatePct,
  };

  for (const hr of hrUsers) {
    await sendSystemEmail({
      to: hr.email,
      subject: `Weekly HR Mail Analytics Summary — ${company.name}`,
      text: [
        `Hello ${hr.name},`,
        "",
        `Here is your 7-day mail & analytics summary for ${company.name} (ending ${formatDateInTimezone(now, cfg.timezone)} ${cfg.timezone}):`,
        `- Mails created: ${summary.mailsTotal} (Approved pipeline: ${summary.mailsApproved}, Sent: ${summary.mailsSent}, Rejected: ${summary.mailsRejected}, Not sent: ${summary.mailsNotSent})`,
        `- Emails sent: ${summary.emailsSent} | Opened: ${summary.opened} | Bounced: ${summary.bounced}`,
        `- Customer replies: ${summary.replied} (Accepted: ${summary.accepted}, Rejected: ${summary.rejected})`,
        `- Internal leave requests (all time): ${summary.leavesTotal}`,
        `- Announcements read rate: ${summary.announcementReadRatePct}%`,
      ].join("\n"),
      metadata: {
        kind: "HR_WEEKLY_SUMMARY",
        companyId,
        summary,
      },
    });
  }

  await recordAuditLog({
    companyId,
    actorId: actorId ?? null,
    action: "HR_WEEKLY_SUMMARY_EMAIL_SENT",
    targetType: "Company",
    targetId: companyId,
    metadata: { recipientCount: hrUsers.length, summary },
  });

  return { sentCount: hrUsers.length, summary };
}
