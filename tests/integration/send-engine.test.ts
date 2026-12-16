import "dotenv/config";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MailScope, MailStatus, Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hashSecret } from "@/lib/crypto";
import { processMailSendJob } from "@/lib/send-engine";

describe("Sending engine (2,000+ batching, retries, cap, suppression, test mode)", () => {
  let companyId = "";
  let authorId = "";
  const originalKey = process.env.RESEND_API_KEY;
  const originalRateLimit = process.env.RESEND_RATE_LIMIT_MS;
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

  beforeAll(async () => {
    const pwHash = await hashSecret("SendEngine!2026");
    const company = await prisma.company.create({
      data: {
        name: `BatchCo ${suffix}`,
        slug: `batchco-${suffix}`,
        settings: {
          create: {
            timezone: "UTC",
            dailySendCap: 5000,
            testModeEnabled: false,
          },
        },
      },
    });
    companyId = company.id;

    const user = await prisma.user.create({
      data: {
        companyId,
        name: "Sender User",
        email: `sender-${suffix}@batchco.test`,
        passwordHash: pwHash,
        role: Role.STAFF,
        status: UserStatus.ACTIVE,
        mustChangePassword: false,
      },
    });
    authorId = user.id;
  });

  afterEach(() => {
    process.env.RESEND_API_KEY = originalKey;
    process.env.RESEND_RATE_LIMIT_MS = originalRateLimit;
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    if (companyId) {
      await prisma.company.delete({ where: { id: companyId } }).catch(() => undefined);
    }
    await prisma.$disconnect();
  });

  it("batches 2,050 recipients in 100-item Resend batches and retries 429 with backoff", async () => {
    process.env.RESEND_API_KEY = "re_test_mock_key";
    process.env.RESEND_RATE_LIMIT_MS = "0";

    let callCount = 0;
    let simulated429Once = false;

    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const payload = JSON.parse(String(init?.body || "[]")) as Array<{ to: string[] }>;
      if (!simulated429Once) {
        simulated429Once = true;
        return new Response("Rate limit exceeded", {
          status: 429,
          headers: { "retry-after": "0" },
        });
      }
      callCount++;
      return new Response(
        JSON.stringify({
          data: payload.map((_, idx) => ({ id: `re_msg_${callCount}_${idx}` })),
        }),
        { status: 200 },
      );
    });

    const mail = await prisma.mail.create({
      data: {
        companyId,
        authorId,
        scope: MailScope.EXTERNAL,
        type: "follow-up",
        subject: "2050 Batch Test",
        body: "Hello from BatchCo.",
        recipientCount: 2050,
        status: MailStatus.QUEUED,
      },
    });

    const recipientsData = Array.from({ length: 2050 }, (_, i) => ({
      companyId,
      mailId: mail.id,
      email: `bulk${i + 1}@customer.test`,
      name: `User ${i + 1}`,
      company: "CustomerCo",
      deliveryStatus: "PENDING",
    }));
    await prisma.recipient.createMany({ data: recipientsData });

    await processMailSendJob(mail.id);

    // 2,050 / 100 = 21 batches (+ 1 retry on 429 = 22 fetch calls)
    expect(callCount).toBe(21);
    expect(fetchMock).toHaveBeenCalledTimes(22);

    const updated = await prisma.mail.findUniqueOrThrow({ where: { id: mail.id } });
    expect(updated.status).toBe(MailStatus.SENT);
    expect(updated.notSentReason).toBeNull();

    const sentRecipients = await prisma.recipient.count({
      where: { mailId: mail.id, deliveryStatus: "SENT" },
    });
    expect(sentRecipients).toBe(2050);
  });

  it("enforces daily send cap, skips suppressed emails, records permanent failure reasons, and supports test mode", async () => {
    process.env.RESEND_API_KEY = "re_test_mock_key";
    process.env.RESEND_RATE_LIMIT_MS = "0";

    // Permanent 4xx failure stores visible notSentReason
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("Invalid sender domain", { status: 403 }),
    );

    const failMail = await prisma.mail.create({
      data: {
        companyId,
        authorId,
        scope: MailScope.EXTERNAL,
        type: "follow-up",
        subject: "Fail Test",
        body: "Body",
        recipientCount: 1,
        status: MailStatus.QUEUED,
        recipients: {
          create: { companyId, email: "someone@ext.test", deliveryStatus: "PENDING" },
        },
      },
    });
    await processMailSendJob(failMail.id);

    const failedResult = await prisma.mail.findUniqueOrThrow({ where: { id: failMail.id } });
    expect(failedResult.status).toBe(MailStatus.FAILED);
    expect(failedResult.notSentReason).toContain("403");

    // Daily send cap reached -> held back with clear reason
    await prisma.companySettings.update({
      where: { companyId },
      data: { dailySendCap: 10 }, // already sent 2050 today!
    });

    const cappedMail = await prisma.mail.create({
      data: {
        companyId,
        authorId,
        scope: MailScope.EXTERNAL,
        type: "quotation",
        subject: "Capped Mail",
        body: "Body",
        recipientCount: 2,
        status: MailStatus.QUEUED,
        recipients: {
          create: [
            { companyId, email: "cap1@ext.test", deliveryStatus: "PENDING" },
            { companyId, email: "cap2@ext.test", deliveryStatus: "PENDING" },
          ],
        },
      },
    });
    await processMailSendJob(cappedMail.id);

    const cappedResult = await prisma.mail.findUniqueOrThrow({ where: { id: cappedMail.id } });
    expect(cappedResult.status).toBe(MailStatus.FAILED);
    expect(cappedResult.notSentReason).toContain("daily send cap reached");

    // Reset cap and enable test mode -> sends single email to testModeEmail
    await prisma.companySettings.update({
      where: { companyId },
      data: { dailySendCap: 10000, testModeEnabled: true, testModeEmail: "qa-sink@batchco.test" },
    });

    await prisma.suppressionEntry.create({
      data: { companyId, email: "unsub@ext.test", reason: "UNSUBSCRIBED" },
    });

    vi.restoreAllMocks();
    const testFetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "re_test_mode_1" }), { status: 200 }),
      );

    const testMail = await prisma.mail.create({
      data: {
        companyId,
        authorId,
        scope: MailScope.EXTERNAL,
        type: "follow-up",
        subject: "Test Mode Mail",
        body: "Body",
        recipientCount: 2,
        status: MailStatus.QUEUED,
        recipients: {
          create: [
            { companyId, email: "unsub@ext.test", deliveryStatus: "PENDING" },
            { companyId, email: "real@ext.test", deliveryStatus: "PENDING" },
          ],
        },
      },
    });
    await processMailSendJob(testMail.id);

    expect(testFetch).toHaveBeenCalledTimes(1);
    const recipients = await prisma.recipient.findMany({ where: { mailId: testMail.id } });
    const skipped = recipients.find((r) => r.email === "unsub@ext.test");
    const testSent = recipients.find((r) => r.email === "real@ext.test");
    expect(skipped?.deliveryStatus).toBe("SKIPPED_SUPPRESSED");
    expect(testSent?.deliveryStatus).toBe("TEST_SENT");
  });
});
