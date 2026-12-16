import crypto from "node:crypto";
import { MailScope, MailStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isDevMailboxEnabled } from "@/lib/env";
import { appendExternalUnsubscribeFooter } from "@/lib/unsubscribe";
import { recordAuditLog } from "@/lib/auth";
import { ensureMailReplyToAddress } from "@/lib/reply-to";

export const RESEND_BATCH_SIZE = 100;

interface BatchEmailItem {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html?: string;
  reply_to?: string;
  headers?: Record<string, string>;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class PermanentSendError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentSendError";
  }
}

async function sendResendBatchWithRetry(
  items: BatchEmailItem[],
  apiKey: string,
  maxRetries = 3,
): Promise<Array<{ id: string }>> {
  let attempt = 0;
  let lastError: Error | null = null;

  while (attempt <= maxRetries) {
    try {
      const res = await fetch("https://api.resend.com/emails/batch", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(items),
      });

      if (res.ok) {
        const json = (await res.json()) as { data?: Array<{ id: string }> };
        if (!Array.isArray(json.data) || json.data.length !== items.length) {
          throw new Error("Unexpected Resend batch response length.");
        }
        return json.data;
      }

      const bodyText = await res.text().catch(() => "");
      if (res.status === 429 || res.status >= 500) {
        const retryAfter = Number(res.headers.get("retry-after") || "0");
        const delayMs = retryAfter > 0 ? retryAfter * 1000 : 400 * Math.pow(2, attempt);
        lastError = new Error(`Resend HTTP ${res.status}: ${bodyText.slice(0, 200)}`);
        if (attempt < maxRetries) {
          await sleep(delayMs);
          attempt++;
          continue;
        }
        throw lastError;
      }

      // 4xx permanent error
      throw new PermanentSendError(
        `Resend rejected batch (${res.status}): ${bodyText.slice(0, 200)}`,
      );
    } catch (err) {
      if (err instanceof PermanentSendError) {
        throw err;
      }
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxRetries) {
        await sleep(400 * Math.pow(2, attempt));
        attempt++;
        continue;
      }
      throw lastError;
    }
  }

  throw lastError ?? new Error("Resend batch failed after retries.");
}

async function sendSingleResendWithRetry(
  item: BatchEmailItem,
  apiKey: string,
  maxRetries = 3,
): Promise<{ id: string }> {
  let attempt = 0;
  let lastError: Error | null = null;

  while (attempt <= maxRetries) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(item),
      });

      if (res.ok) {
        const json = (await res.json()) as { id: string };
        return json;
      }

      const bodyText = await res.text().catch(() => "");
      if (res.status === 429 || res.status >= 500) {
        const retryAfter = Number(res.headers.get("retry-after") || "0");
        const delayMs = retryAfter > 0 ? retryAfter * 1000 : 400 * Math.pow(2, attempt);
        lastError = new Error(`Resend HTTP ${res.status}: ${bodyText.slice(0, 200)}`);
        if (attempt < maxRetries) {
          await sleep(delayMs);
          attempt++;
          continue;
        }
        throw lastError;
      }

      throw new PermanentSendError(
        `Resend rejected email (${res.status}): ${bodyText.slice(0, 200)}`,
      );
    } catch (err) {
      if (err instanceof PermanentSendError) {
        throw err;
      }
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxRetries) {
        await sleep(400 * Math.pow(2, attempt));
        attempt++;
        continue;
      }
      throw lastError;
    }
  }

  throw lastError ?? new Error("Resend send failed after retries.");
}

export async function processMailSendJob(mailId: string): Promise<void> {
  const mail = await prisma.mail.findUnique({
    where: { id: mailId },
    include: {
      company: { include: { settings: true } },
      author: { select: { id: true, name: true, email: true } },
    },
  });

  if (!mail) return;
  if (!mail.company.isActive) {
    await prisma.mail.update({
      where: { id: mail.id },
      data: {
        status: MailStatus.FAILED,
        notSentReason: "Company account is suspended. Sending paused.",
      },
    });
    return;
  }
  if (mail.status !== MailStatus.APPROVED && mail.status !== MailStatus.QUEUED) {
    return;
  }

  const companyId = mail.companyId;
  const settings = mail.company.settings;
  const replyToAddress = await ensureMailReplyToAddress(mail);
  const fromEmail =
    process.env.RESEND_FROM_EMAIL?.trim() || "Inbox Craft <no-reply@inboxcraft.local>";
  const senderLabel = settings?.defaultSenderName
    ? `${settings.defaultSenderName} <${fromEmail.replace(/^.*<([^>]+)>$/, "$1")}>`
    : fromEmail;

  const pendingRecipients = await prisma.recipient.findMany({
    where: {
      companyId,
      mailId: mail.id,
      deliveryStatus: "PENDING",
    },
    orderBy: { createdAt: "asc" },
  });

  if (pendingRecipients.length === 0) {
    await prisma.mail.update({
      where: { id: mail.id },
      data: {
        status: MailStatus.FAILED,
        notSentReason: "No pending recipients found to send.",
      },
    });
    return;
  }

  // 1. Suppression list check (EXTERNAL mails)
  let sendable = pendingRecipients;
  let suppressedCount = 0;

  if (mail.scope === MailScope.EXTERNAL) {
    const suppressions = await prisma.suppressionEntry.findMany({
      where: { companyId },
      select: { email: true, reason: true },
    });
    const suppressionMap = new Map<string, string>();
    for (const s of suppressions) {
      suppressionMap.set(s.email.toLowerCase(), s.reason || "SUPPRESSED");
    }

    const suppressedRows: Array<{ id: string; reason: string }> = [];
    const nonSuppressed: typeof pendingRecipients = [];
    for (const r of pendingRecipients) {
      const reason = suppressionMap.get(r.email.toLowerCase());
      if (reason) {
        suppressedRows.push({ id: r.id, reason });
      } else {
        nonSuppressed.push(r);
      }
    }

    suppressedCount = suppressedRows.length;
    if (suppressedRows.length > 0) {
      // Group updates by suppression reason
      const byReason = new Map<string, string[]>();
      for (const item of suppressedRows) {
        const list = byReason.get(item.reason) ?? [];
        list.push(item.id);
        byReason.set(item.reason, list);
      }
      for (const [reason, ids] of byReason.entries()) {
        await prisma.recipient.updateMany({
          where: { id: { in: ids }, companyId },
          data: {
            deliveryStatus: "SKIPPED_SUPPRESSED",
            notSentReason: `Skipped: address on suppression list (${reason})`,
          },
        });
      }
    }
    sendable = nonSuppressed;
  }

  if (sendable.length === 0) {
    const msg = `All ${suppressedCount} recipient(s) were skipped (on company suppression list).`;
    await prisma.$transaction([
      prisma.mail.update({
        where: { id: mail.id },
        data: { status: MailStatus.FAILED, notSentReason: msg },
      }),
      prisma.approvalEvent.create({
        data: {
          companyId,
          mailId: mail.id,
          actorId: mail.authorId,
          action: "SEND_SKIPPED_ALL_SUPPRESSED",
          note: msg,
        },
      }),
    ]);
    return;
  }

  // 2. Daily send cap per company (EXTERNAL mails)
  const cap = settings?.dailySendCap ?? 5000;
  let toSend = sendable;
  let heldBackCount = 0;

  if (mail.scope === MailScope.EXTERNAL) {
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    const sentToday = await prisma.recipient.count({
      where: {
        companyId,
        deliveryStatus: { in: ["SENT", "DELIVERED", "OPENED", "CLICKED", "TEST_SENT"] },
        updatedAt: { gte: startOfDay },
        mail: { scope: MailScope.EXTERNAL },
      },
    });
    const remaining = Math.max(0, cap - sentToday);

    if (remaining === 0) {
      const reason = `Held back: daily send cap reached (${sentToday}/${cap} sent today).`;
      await prisma.$transaction([
        prisma.recipient.updateMany({
          where: { id: { in: sendable.map((r) => r.id) }, companyId },
          data: { deliveryStatus: "HELD_BACK", notSentReason: reason },
        }),
        prisma.mail.update({
          where: { id: mail.id },
          data: { status: MailStatus.FAILED, notSentReason: reason },
        }),
        prisma.approvalEvent.create({
          data: {
            companyId,
            mailId: mail.id,
            actorId: mail.authorId,
            action: "HELD_BACK_DAILY_CAP",
            note: reason,
          },
        }),
      ]);
      await recordAuditLog({
        companyId,
        actorId: mail.authorId,
        action: "MAIL_HELD_BACK_DAILY_CAP",
        targetType: "Mail",
        targetId: mail.id,
        metadata: { sentToday, cap },
      });
      return;
    }

    if (sendable.length > remaining) {
      toSend = sendable.slice(0, remaining);
      const heldBack = sendable.slice(remaining);
      heldBackCount = heldBack.length;
      await prisma.recipient.updateMany({
        where: { id: { in: heldBack.map((r) => r.id) }, companyId },
        data: {
          deliveryStatus: "HELD_BACK",
          notSentReason: `Held back: daily send cap (${cap}) reached.`,
        },
      });
    }
  }

  const apiKey = process.env.RESEND_API_KEY?.trim();

  // 3. Test mode: sends to a single test address
  if (settings?.testModeEnabled) {
    const testAddr = settings.testModeEmail?.trim().toLowerCase();
    if (!testAddr) {
      const reason = "Test mode is enabled, but no test email address is configured.";
      await prisma.$transaction([
        prisma.recipient.updateMany({
          where: { id: { in: toSend.map((r) => r.id) }, companyId },
          data: { deliveryStatus: "FAILED", notSentReason: reason },
        }),
        prisma.mail.update({
          where: { id: mail.id },
          data: { status: MailStatus.FAILED, notSentReason: reason },
        }),
      ]);
      return;
    }

    const rendered =
      mail.scope === MailScope.EXTERNAL
        ? appendExternalUnsubscribeFooter({
            body: mail.body,
            companyName: mail.company.name,
            footerAddress: settings.companyFooterAddress,
            companyId,
            email: testAddr,
          })
        : {
            text: `${mail.body}\n\n— Sent internally by ${mail.author.name} (${mail.company.name})`,
            html: undefined,
          };

    const subject = `[TEST MODE · ${toSend.length} recipient(s)] ${mail.subject}`;
    let msgId = `dev_test_${crypto.randomUUID()}`;

    try {
      if (apiKey) {
        const res = await sendSingleResendWithRetry(
          {
            from: senderLabel,
            to: [testAddr],
            subject,
            text: rendered.text,
            html: rendered.html,
            reply_to: replyToAddress,
          },
          apiKey,
        );
        msgId = res.id;
      } else if (isDevMailboxEnabled()) {
        await prisma.devEmailMessage.create({
          data: {
            to: testAddr,
            subject,
            text: rendered.text,
            html: rendered.html ?? null,
            metadata: {
              kind: "TEST_MODE_MAIL",
              mailId: mail.id,
              replyTo: replyToAddress,
              originalCount: toSend.length,
            },
          },
        });
      }

      await prisma.$transaction([
        prisma.recipient.updateMany({
          where: { id: { in: toSend.map((r) => r.id) }, companyId },
          data: {
            deliveryStatus: "TEST_SENT",
            resendMessageId: msgId,
          },
        }),
        prisma.mail.update({
          where: { id: mail.id },
          data: {
            status: heldBackCount > 0 ? MailStatus.FAILED : MailStatus.SENT,
            sentAt: new Date(),
            notSentReason:
              heldBackCount > 0
                ? `Partially held back: ${toSend.length} test-sent, ${heldBackCount} held back by daily cap (${cap}).`
                : suppressedCount > 0
                  ? `${suppressedCount} suppressed address(es) skipped.`
                  : null,
          },
        }),
        prisma.approvalEvent.create({
          data: {
            companyId,
            mailId: mail.id,
            actorId: mail.authorId,
            action: "TEST_MODE_SENT",
            note: `Sent single test email to ${testAddr} for ${toSend.length} recipient(s).`,
          },
        }),
      ]);
      return;
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Test mode send failed.";
      await prisma.$transaction([
        prisma.recipient.updateMany({
          where: { id: { in: toSend.map((r) => r.id) }, companyId },
          data: { deliveryStatus: "FAILED", notSentReason: reason },
        }),
        prisma.mail.update({
          where: { id: mail.id },
          data: { status: MailStatus.FAILED, notSentReason: reason },
        }),
      ]);
      return;
    }
  }

  // 4. Batch sending (100 per batch) respecting rate limits + exponential backoff retries
  const rateDelayMs = Number(process.env.RESEND_RATE_LIMIT_MS ?? "550");
  let sentCount = 0;
  let failedCount = 0;
  let lastFailureReason: string | null = null;

  for (let offset = 0; offset < toSend.length; offset += RESEND_BATCH_SIZE) {
    const batch = toSend.slice(offset, offset + RESEND_BATCH_SIZE);
    const batchPayloads: BatchEmailItem[] = batch.map((recipient) => {
      if (mail.scope === MailScope.EXTERNAL) {
        const rendered = appendExternalUnsubscribeFooter({
          body: mail.body,
          companyName: mail.company.name,
          footerAddress: settings?.companyFooterAddress,
          companyId,
          email: recipient.email,
        });
        return {
          from: senderLabel,
          to: [recipient.email],
          subject: mail.subject,
          text: rendered.text,
          html: rendered.html,
          reply_to: replyToAddress,
          headers: {
            "List-Unsubscribe": `<${rendered.unsubscribeUrl}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
        };
      }

      return {
        from: senderLabel,
        to: [recipient.email],
        subject: `[Internal] ${mail.subject}`,
        text: `${mail.body}\n\n— Sent internally by ${mail.author.name} (${mail.company.name})`,
        reply_to: replyToAddress,
      };
    });

    try {
      let messageIds: string[];
      if (apiKey) {
        const results = await sendResendBatchWithRetry(batchPayloads, apiKey, 3);
        messageIds = results.map((r) => r.id);
      } else {
        messageIds = batch.map((r) => `dev_${r.id}`);
        if (isDevMailboxEnabled()) {
          await prisma.devEmailMessage.createMany({
            data: batch.map((r, idx) => ({
              to: r.email.toLowerCase(),
              subject: batchPayloads[idx]!.subject,
              text: batchPayloads[idx]!.text,
              html: batchPayloads[idx]!.html ?? null,
              metadata: {
                kind: mail.scope === MailScope.INTERNAL ? "INTERNAL_MAIL" : "EXTERNAL_MAIL",
                mailId: mail.id,
                replyTo: replyToAddress,
                resendMessageId: messageIds[idx],
              } as Prisma.InputJsonValue,
            })),
          });
        }
      }

      // Persist per-recipient SENT status & resendMessageId cleanly in one parameterized SQL batch
      const values = batch.map((r, idx) => Prisma.sql`(${r.id}, ${messageIds[idx]!})`);
      await prisma.$executeRaw`
        UPDATE "Recipient" AS r
        SET "deliveryStatus" = 'SENT',
            "resendMessageId" = v.msg_id,
            "updatedAt" = NOW()
        FROM (VALUES ${Prisma.join(values)}) AS v(id, msg_id)
        WHERE r.id = v.id AND r."companyId" = ${companyId}
      `;
      sentCount += batch.length;
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Batch delivery failed.";
      lastFailureReason = reason;
      failedCount += batch.length;
      await prisma.recipient.updateMany({
        where: { id: { in: batch.map((r) => r.id) }, companyId },
        data: { deliveryStatus: "FAILED", notSentReason: reason },
      });
    }

    if (apiKey && rateDelayMs > 0 && offset + RESEND_BATCH_SIZE < toSend.length) {
      await sleep(rateDelayMs);
    }
  }

  let finalStatus: MailStatus = MailStatus.SENT;
  let finalReason: string | null = null;

  if (failedCount > 0) {
    finalStatus = MailStatus.FAILED;
    finalReason = lastFailureReason || `${failedCount} recipient(s) failed to send.`;
  } else if (heldBackCount > 0) {
    finalStatus = MailStatus.FAILED;
    finalReason = `Partially held back: ${sentCount} sent, ${heldBackCount} held back by daily send cap (${cap}).`;
  } else if (suppressedCount > 0) {
    finalReason = `${suppressedCount} suppressed address(es) skipped.`;
  }

  await prisma.$transaction([
    prisma.mail.update({
      where: { id: mail.id },
      data: {
        status: finalStatus,
        sentAt: sentCount > 0 ? new Date() : null,
        notSentReason: finalReason,
      },
    }),
    prisma.approvalEvent.create({
      data: {
        companyId,
        mailId: mail.id,
        actorId: mail.authorId,
        action: finalStatus === MailStatus.SENT ? "MAIL_DELIVERY_SENT" : "MAIL_DELIVERY_FAILED",
        note: finalReason || `Sent to ${sentCount} recipient(s).`,
      },
    }),
  ]);

  await recordAuditLog({
    companyId,
    actorId: mail.authorId,
    action: finalStatus === MailStatus.SENT ? "MAIL_BATCH_SENT" : "MAIL_BATCH_FAILED",
    targetType: "Mail",
    targetId: mail.id,
    metadata: { sentCount, failedCount, heldBackCount, suppressedCount },
  });
}
