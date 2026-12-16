import { MailStatus } from "@prisma/client";
import { PgBoss } from "pg-boss";
import { prisma } from "@/lib/prisma";
import { processMailSendJob } from "@/lib/send-engine";
import { createAutomationMailForApproval } from "@/lib/staff-automations";
import { sendWeeklySummaryToHr } from "@/lib/analytics";
import { executeAutomationById } from "@/lib/automation-engine";

const globalForBoss = globalThis as unknown as {
  pgBoss?: PgBoss;
  pgBossStartPromise?: Promise<PgBoss>;
  pgBossWorkerStarted?: boolean;
};

export const MAIL_SEND_QUEUE = "mail-send-dispatch";

export const STAFF_AUTOMATION_QUEUES = {
  FOLLOW_UP_NO_REPLY: "staff-follow-up-no-reply",
  INVOICE_REMINDER_SERIES: "staff-invoice-reminder-series",
  MEETING_REMINDER: "staff-meeting-reminder",
  WEEKLY_TEAM_REPORT_TO_HR: "manager-weekly-team-report",
  TEAM_REMINDER: "manager-team-reminder",
  RENEWAL_REMINDER: "manager-renewal-reminder",
  WAITING_24H_REMINDER: "mail-waiting-24h-reminder",
  HR_WEEKLY_SUMMARY: "hr-weekly-summary",
  UNIVERSAL_SCHEDULED: "universal-scheduled-automation",
} as const;

export async function getJobBoss(): Promise<PgBoss | null> {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) return null;

  if (globalForBoss.pgBoss) {
    return globalForBoss.pgBoss;
  }

  if (!globalForBoss.pgBossStartPromise) {
    const boss = new PgBoss({
      connectionString,
      openTelemetry: { enabled: false },
    });
    boss.on("error", (err) => {
      console.error("[pg-boss] Error:", err);
    });
    globalForBoss.pgBossStartPromise = boss
      .start()
      .then(async (started) => {
        await started
          .createQueue(MAIL_SEND_QUEUE, {
            retryLimit: 3,
            retryBackoff: true,
            retryDelay: 15,
          })
          .catch(() => undefined);

        for (const queueName of Object.values(STAFF_AUTOMATION_QUEUES)) {
          await started.createQueue(queueName).catch(() => undefined);
        }

        if (!globalForBoss.pgBossWorkerStarted) {
          globalForBoss.pgBossWorkerStarted = true;
          await started.work<{ mailId: string }>(
            MAIL_SEND_QUEUE,
            { pollingIntervalSeconds: 0.5, batchSize: 1 },
            async (jobs) => {
              for (const job of jobs) {
                if (job.data?.mailId) {
                  await processMailSendJob(job.data.mailId);
                }
              }
            },
          );

          await started.work<{ automationId: string; companyId: string; userId: string }>(
            STAFF_AUTOMATION_QUEUES.FOLLOW_UP_NO_REPLY,
            { pollingIntervalSeconds: 2, batchSize: 1 },
            async (jobs) => {
              for (const job of jobs) {
                if (!job.data?.automationId || !job.data?.companyId) continue;
                const automation = await prisma.automation.findFirst({
                  where: { id: job.data.automationId, companyId: job.data.companyId },
                  include: {
                    company: { select: { name: true } },
                    createdBy: { select: { id: true, name: true } },
                  },
                });
                if (!automation || !automation.isActive) continue;
                await createAutomationMailForApproval({
                  companyId: automation.companyId,
                  companyName: automation.company.name,
                  userId: automation.createdBy.id,
                  userName: automation.createdBy.name,
                  automationId: automation.id,
                  triggerType: "FOLLOW_UP_NO_REPLY",
                  config: (automation.configJson as Record<string, unknown>) || {},
                });
              }
            },
          );

          await started.work<{ companyId: string; actorId?: string }>(
            STAFF_AUTOMATION_QUEUES.HR_WEEKLY_SUMMARY,
            { pollingIntervalSeconds: 5, batchSize: 1 },
            async (jobs) => {
              for (const job of jobs) {
                if (job.data?.companyId) {
                  await sendWeeklySummaryToHr(job.data.companyId, job.data.actorId ?? null);
                }
              }
            },
          );

          await started.work<{ automationId: string; companyId: string }>(
            STAFF_AUTOMATION_QUEUES.UNIVERSAL_SCHEDULED,
            { pollingIntervalSeconds: 2, batchSize: 1 },
            async (jobs) => {
              for (const job of jobs) {
                if (job.data?.automationId && job.data?.companyId) {
                  await executeAutomationById({
                    automationId: job.data.automationId,
                    companyId: job.data.companyId,
                    triggerSource: "SCHEDULE",
                  });
                }
              }
            },
          );
        }

        globalForBoss.pgBoss = started;
        return started;
      })
      .catch((err) => {
        globalForBoss.pgBossStartPromise = undefined;
        throw err;
      });
  }

  return globalForBoss.pgBossStartPromise;
}

export async function enqueueMailSend(
  mailId: string,
  companyId: string,
  options?: { immediate?: boolean },
): Promise<string | null> {
  await prisma.mail.update({
    where: { id: mailId },
    data: { status: MailStatus.QUEUED, queuedAt: new Date(), notSentReason: null },
  });

  if (options?.immediate) {
    // Internal / immediate mails still record via pg-boss queue or execute directly via the same engine
    await processMailSendJob(mailId);
    return null;
  }

  try {
    const boss = await getJobBoss();
    if (boss) {
      const jobId = await boss.send(
        MAIL_SEND_QUEUE,
        { mailId, companyId },
        { retryLimit: 3, retryBackoff: true, retryDelay: 15 },
      );
      return jobId;
    }
  } catch (err) {
    console.warn("[pg-boss] Queue unavailable, processing directly:", err);
  }

  await processMailSendJob(mailId);
  return null;
}

export async function enqueueStaffAutomationJob(
  queueName: string,
  payload: Record<string, unknown>,
  options?: { startAfterSeconds?: number },
): Promise<string | null> {
  try {
    const boss = await getJobBoss();
    if (!boss) return null;
    const jobId = await boss.send(queueName, payload, {
      startAfter: options?.startAfterSeconds,
    });
    return jobId;
  } catch (err) {
    console.warn("[pg-boss] Failed to enqueue job (falling back gracefully):", err);
    return null;
  }
}
