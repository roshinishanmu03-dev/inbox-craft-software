import crypto from "node:crypto";
import { MailScope, MailStatus, ReplyOutcome, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export interface SeedAnalyticsOptions {
  companyId: string;
  targetDate?: string; // YYYY-MM-DD (interpreted in UTC/midday safe window)
  mailCount?: number; // Default 2050
}

export interface SeedAnalyticsSummary {
  companyId: string;
  targetDate: string;
  totalMails: number;
  totalEmails: number;
  byStatus: Record<MailStatus, number>;
  sentEmails: number;
  bouncedEmails: number;
  openedEmails: number;
  repliedEmails: number;
  acceptedEmails: number;
  rejectedEmails: number;
}

const RECIPIENT_COMPANIES = [
  "Acme Corp",
  "Globex",
  "Initech",
  "Wayne Enterprises",
  "Stark Industries",
];

export async function seedAnalyticsDataset(
  options: SeedAnalyticsOptions,
): Promise<SeedAnalyticsSummary> {
  const targetDate = options.targetDate || new Date().toISOString().slice(0, 10);
  const mailCount = Math.max(options.mailCount ?? 2050, 2000);

  const users = await prisma.user.findMany({
    where: { companyId: options.companyId, status: "ACTIVE" },
    orderBy: { role: "asc" },
    select: { id: true, email: true, name: true, role: true },
  });

  if (users.length === 0) {
    throw new Error(`No active users found for company ${options.companyId}`);
  }

  await prisma.mail.deleteMany({
    where: {
      companyId: options.companyId,
      id: { startsWith: "seedm_" },
    },
  });

  const suffix = crypto.randomBytes(3).toString("hex");
  const nowMs = Date.now();
  const middayMs = new Date(`${targetDate}T12:00:00.000Z`).getTime();
  const dayStartMs = new Date(`${targetDate}T00:00:00.000Z`).getTime();
  // Keep seeded timestamps on targetDate and never in the future relative to wall clock now
  const anchorMs =
    middayMs > nowMs ? Math.max(dayStartMs + 60_000, nowMs - 180 * 60 * 1000) : middayMs;
  const maxAllowedMs = Math.min(dayStartMs + 23 * 3600 * 1000, nowMs - 60_000);

  const statusCounts: Record<MailStatus, number> = {
    DRAFT: 0,
    WAITING_MANAGER: 0,
    CHANGES_REQUESTED: 0,
    WAITING_HR: 0,
    APPROVED: 0,
    QUEUED: 0,
    SENT: 0,
    FAILED: 0,
    REJECTED: 0,
  };

  let sentEmails = 0;
  let bouncedEmails = 0;
  let openedEmails = 0;
  let repliedEmails = 0;
  let acceptedEmails = 0;
  let rejectedEmails = 0;

  const mailRows: Prisma.MailCreateManyInput[] = [];
  const recipientRows: Prisma.RecipientCreateManyInput[] = [];

  for (let i = 0; i < mailCount; i++) {
    const id = `seedm_${suffix}_${i}`;
    const author = users[i % users.length]!;
    const isInternal = i % 10 === 0;
    const scope = isInternal ? MailScope.INTERNAL : MailScope.EXTERNAL;

    // Deterministic distribution across statuses (~70% SENT, remaining split across unsent reasons)
    let status: MailStatus = MailStatus.SENT;
    const mod = i % 20;
    if (mod === 14) status = MailStatus.DRAFT;
    else if (mod === 15) status = MailStatus.WAITING_MANAGER;
    else if (mod === 16) status = MailStatus.WAITING_HR;
    else if (mod === 17) status = MailStatus.CHANGES_REQUESTED;
    else if (mod === 18) status = MailStatus.REJECTED;
    else if (mod === 19 && i % 40 === 19) status = MailStatus.FAILED;
    else if (mod === 19) status = MailStatus.QUEUED;

    statusCounts[status]++;

    // Spread cleanly across hours on targetDate while never exceeding current wall-clock time
    const offsetMinutes = (i % 180) - 90;
    const rawTs = anchorMs + offsetMinutes * 60 * 1000;
    const createdAt = new Date(
      targetDate === new Date().toISOString().slice(0, 10)
        ? Math.min(Math.max(dayStartMs + 60_000, rawTs), maxAllowedMs)
        : rawTs,
    );
    const recipientCompany = RECIPIENT_COMPANIES[i % RECIPIENT_COMPANIES.length]!;

    mailRows.push({
      id,
      companyId: options.companyId,
      authorId: author.id,
      scope,
      type: isInternal ? "team report" : i % 3 === 0 ? "quotation" : "follow-up",
      recipientCompany: isInternal ? null : recipientCompany,
      subject: `Analytics Mail #${i + 1} (${suffix})`,
      body: `Automated analytics seed body #${i + 1}.`,
      recipientCount: 1,
      status,
      notSentReason:
        status === MailStatus.FAILED ? "Seeded delivery failure for daily report testing." : null,
      replyToAddress: `reply+${id}@replies.inboxcraft.local`,
      sentAt: status === MailStatus.SENT ? createdAt : null,
      createdAt,
      updatedAt: createdAt,
    });

    let deliveryStatus = "PENDING";
    let openedAt: Date | null = null;
    let bouncedAt: Date | null = null;
    let hasReplied = false;
    let lastRepliedAt: Date | null = null;
    let replyOutcome: ReplyOutcome = ReplyOutcome.NONE;

    if (status === MailStatus.SENT) {
      if (!isInternal && i % 25 === 0) {
        deliveryStatus = "BOUNCED";
        bouncedAt = createdAt;
        bouncedEmails++;
      } else {
        sentEmails++;
        if (i % 4 === 0) {
          deliveryStatus = "OPENED";
          openedAt = createdAt;
          openedEmails++;
        } else if (i % 5 === 0) {
          deliveryStatus = "DELIVERED";
        } else {
          deliveryStatus = "SENT";
        }

        if (!isInternal && i % 10 === 2) {
          hasReplied = true;
          lastRepliedAt = createdAt;
          repliedEmails++;
          if (i % 20 === 2) {
            replyOutcome = ReplyOutcome.ACCEPTED;
            acceptedEmails++;
          } else {
            replyOutcome = ReplyOutcome.REJECTED;
            rejectedEmails++;
          }
        }
      }
    } else if (status === MailStatus.FAILED) {
      deliveryStatus = "FAILED";
    }

    recipientRows.push({
      companyId: options.companyId,
      mailId: id,
      email: isInternal ? author.email : `contact.${i}.${suffix}@client.example`,
      name: `Contact ${i + 1}`,
      company: isInternal ? "Internal" : recipientCompany,
      deliveryStatus,
      openedAt,
      bouncedAt,
      hasReplied,
      lastRepliedAt,
      replyOutcome,
      createdAt,
      updatedAt: createdAt,
    });
  }

  // Insert in chunks inside createMany (fast bulk SQL)
  const CHUNK_SIZE = 500;
  for (let i = 0; i < mailRows.length; i += CHUNK_SIZE) {
    await prisma.mail.createMany({ data: mailRows.slice(i, i + CHUNK_SIZE) });
  }
  for (let i = 0; i < recipientRows.length; i += CHUNK_SIZE) {
    await prisma.recipient.createMany({ data: recipientRows.slice(i, i + CHUNK_SIZE) });
  }

  // Seed 1 published announcement + reads for internal read-rate testing if none exists
  const annCount = await prisma.announcement.count({ where: { companyId: options.companyId } });
  if (annCount === 0) {
    const ann = await prisma.announcement.create({
      data: {
        companyId: options.companyId,
        authorId: users[0]!.id,
        title: `Q4 Operations Announcement (${suffix})`,
        body: "Please acknowledge the quarterly operations guidelines.",
        publishedAt: new Date(anchorMs),
      },
    });
    const readerSubset = users.slice(0, Math.max(1, Math.ceil(users.length / 2)));
    await prisma.announcementRead.createMany({
      data: readerSubset.map((u) => ({
        companyId: options.companyId,
        announcementId: ann.id,
        userId: u.id,
        readAt: new Date(anchorMs),
      })),
    });
  }

  return {
    companyId: options.companyId,
    targetDate,
    totalMails: mailCount,
    totalEmails: mailCount,
    byStatus: statusCounts,
    sentEmails,
    bouncedEmails,
    openedEmails,
    repliedEmails,
    acceptedEmails,
    rejectedEmails,
  };
}
