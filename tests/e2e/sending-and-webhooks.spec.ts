import "dotenv/config";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { MailStatus, PrismaClient } from "@prisma/client";
import argon2 from "argon2";
import { signResendWebhookPayload } from "@/lib/webhook";

const prisma = new PrismaClient();
const WEBHOOK_SECRET =
  process.env.RESEND_WEBHOOK_SECRET || "whsec_dGVzdC1pbmJveC1jcmFmdC13ZWJob29rLXNlY3JldC0yMDI2";

async function fetchLatestEmailOtp(request: APIRequestContext, email: string): Promise<string> {
  const res = await request.get(`/api/dev/mailbox?to=${encodeURIComponent(email)}`);
  expect(res.ok()).toBeTruthy();
  const data = await res.json();
  const otpMsg = (data.messages as Array<{ metadata?: { kind?: string; code?: string } }>).find(
    (m) => m.metadata?.kind === "LOGIN_OTP" && m.metadata?.code,
  );
  if (!otpMsg?.metadata?.code) {
    throw new Error(`No LOGIN_OTP found in dev mailbox for ${email}`);
  }
  return otpMsg.metadata.code;
}

async function loginWithEmailOtp(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByTestId("login-email").fill(email);
  await page.getByTestId("login-password").fill(password);
  await page.getByTestId("login-submit").click();

  await expect(page.getByTestId("otp-input")).toBeVisible();
  const code = await fetchLatestEmailOtp(page.request, email);
  await page.getByTestId("otp-input").fill(code);
  await page.getByTestId("otp-submit").click();
}

test.describe
  .serial("Prompt 5: Batch Sending, Suppression, Unsubscribe, Webhooks & Test Mode", () => {
  const staffEmail = "chithritha@quantumq.io";
  const staffPw = "ChithrithaSendTest!2026";
  const mgrEmail = "aakash@quantumq.io";
  const mgrPw = "AakashSendTest!2026";
  const hrEmail = "dhilip@quantumq.io";
  const hrPw = "DhilipSendTest!2026";

  test.beforeAll(async () => {
    const [sHash, mHash, hHash] = await Promise.all([
      argon2.hash(staffPw, { type: argon2.argon2id }),
      argon2.hash(mgrPw, { type: argon2.argon2id }),
      argon2.hash(hrPw, { type: argon2.argon2id }),
    ]);

    const quantumq = await prisma.company.findUniqueOrThrow({ where: { slug: "quantumq" } });
    await prisma.companySettings.update({
      where: { companyId: quantumq.id },
      data: {
        dailySendCap: 5000,
        testModeEnabled: false,
        testModeEmail: null,
      },
    });
    await prisma.suppressionEntry.deleteMany({ where: { companyId: quantumq.id } });

    await prisma.user.update({
      where: { email: staffEmail },
      data: {
        passwordHash: sHash,
        mustChangePassword: false,
        lockedUntil: null,
        failedLoginAttempts: 0,
      },
    });
    await prisma.user.update({
      where: { email: mgrEmail },
      data: {
        passwordHash: mHash,
        mustChangePassword: false,
        lockedUntil: null,
        failedLoginAttempts: 0,
      },
    });
    await prisma.user.update({
      where: { email: hrEmail },
      data: {
        passwordHash: hHash,
        mustChangePassword: false,
        lockedUntil: null,
        failedLoginAttempts: 0,
      },
    });
  });

  test.afterAll(async () => {
    const quantumq = await prisma.company.findUnique({ where: { slug: "quantumq" } });
    if (quantumq) {
      await prisma.companySettings.update({
        where: { companyId: quantumq.id },
        data: {
          dailySendCap: 5000,
          testModeEnabled: false,
          testModeEmail: null,
          leaveRequiresHrApproval: false,
        },
      });
    }
    await prisma.$disconnect();
  });

  test("1,000-recipient batch send via pg-boss, public unsubscribe, signed webhooks, suppression skipping, test mode, and visible failure reason", async ({
    page,
    browser,
  }) => {
    // 1. Staff uploads 1,000 CSV recipients and submits mail
    await loginWithEmailOtp(page, staffEmail, staffPw);
    await expect(page).toHaveURL(/\/staff$/);

    await page.getByTestId("compose-subject").fill("Batch 1000 Product Launch");
    await page.getByTestId("compose-body").fill("Hello! Check out our Q4 product launch.");

    const csvLines = ["email,name,company"];
    for (let i = 1; i <= 1000; i++) {
      csvLines.push(`r${i}@batchsend.test,Person ${i},Org ${i}`);
    }
    await page.getByTestId("csv-file-input").setInputFiles({
      name: "batch-1000.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csvLines.join("\n"), "utf8"),
    });
    await expect(page.getByTestId("csv-valid-count")).toHaveText("1000");

    await page.getByTestId("submit-mail-btn").click();
    await expect(page).toHaveURL(/\/mails\/[^/]+$/);
    await expect(page.getByTestId("mail-page-send-state")).toContainText(
      "Waiting for Manager approval",
    );

    const batchMail = await prisma.mail.findFirstOrThrow({
      where: { subject: "Batch 1000 Product Launch" },
      orderBy: { createdAt: "desc" },
    });
    await page.getByTestId("logout-button").click();

    // 2. Manager approves -> queued with pg-boss and sent in batches of 100
    await loginWithEmailOtp(page, mgrEmail, mgrPw);
    await expect(page).toHaveURL(/\/manager$/);
    await page.getByTestId(`queue-item-${batchMail.id}`).click();
    await page.getByTestId("mgr-approve-btn").click();
    await expect(page.getByTestId("mgr-notice")).toContainText(/QUEUED|SENT/);

    await expect
      .poll(
        async () => {
          const m = await prisma.mail.findUnique({ where: { id: batchMail.id } });
          return m?.status;
        },
        { timeout: 15000 },
      )
      .toBe(MailStatus.SENT);

    const sentCount = await prisma.recipient.count({
      where: { mailId: batchMail.id, deliveryStatus: "SENT" },
    });
    expect(sentCount).toBe(1000);

    // 3. Extract unsubscribe link from dev mailbox for r1@batchsend.test and unsubscribe publicly (unauthenticated!)
    const r1BoxRes = await page.request.get("/api/dev/mailbox?to=r1@batchsend.test");
    const r1Box = await r1BoxRes.json();
    const r1Text = String(r1Box.messages[0]?.text || "");
    const match = r1Text.match(/https?:\/\/[^\s]+\/unsubscribe\?token=[^\s]+/);
    expect(match).not.toBeNull();
    const unsubPath = new URL(match![0]).pathname + new URL(match![0]).search;

    const publicContext = await browser.newContext();
    const publicPage = await publicContext.newPage();
    await publicPage.goto(unsubPath);
    await publicPage.getByTestId("confirm-unsubscribe-btn").click();
    await expect(publicPage.getByTestId("unsubscribe-confirmed")).toBeVisible();
    await publicContext.close();

    // 4. Resend webhooks: reject invalid signature (401), process delivered/opened/clicked/bounced/complained
    const unsignedRes = await page.request.post("/api/webhooks/resend", {
      data: { type: "email.delivered", data: { email_id: "fake" } },
    });
    expect(unsignedRes.status()).toBe(401);

    const sampleRecipients = await prisma.recipient.findMany({
      where: {
        mailId: batchMail.id,
        email: {
          in: [
            "r2@batchsend.test",
            "r3@batchsend.test",
            "r4@batchsend.test",
            "r5@batchsend.test",
            "r6@batchsend.test",
          ],
        },
      },
    });
    const byEmail = new Map(sampleRecipients.map((r) => [r.email, r]));

    const events = [
      { type: "email.delivered", email: "r2@batchsend.test" },
      { type: "email.opened", email: "r3@batchsend.test" },
      { type: "email.clicked", email: "r4@batchsend.test" },
      { type: "email.bounced", email: "r5@batchsend.test" },
      { type: "email.complained", email: "r6@batchsend.test" },
    ];

    for (const [idx, ev] of events.entries()) {
      const recip = byEmail.get(ev.email)!;
      const rawBody = JSON.stringify({
        type: ev.type,
        created_at: new Date().toISOString(),
        data: {
          email_id: recip.resendMessageId,
          to: [ev.email],
          bounce: ev.type === "email.bounced" ? { message: "550 User unknown" } : undefined,
        },
      });
      const svixId = `svix_evt_${idx}_${Date.now()}`;
      const svixTimestamp = String(Math.floor(Date.now() / 1000));
      const svixSignature = signResendWebhookPayload({
        svixId,
        svixTimestamp,
        rawBody,
        secret: WEBHOOK_SECRET,
      });

      const hookRes = await page.request.post("/api/webhooks/resend", {
        headers: {
          "content-type": "application/json",
          "svix-id": svixId,
          "svix-timestamp": svixTimestamp,
          "svix-signature": svixSignature,
        },
        data: rawBody,
      });
      expect(hookRes.status()).toBe(200);
    }

    const updatedRecips = await prisma.recipient.findMany({
      where: {
        mailId: batchMail.id,
        email: {
          in: [
            "r2@batchsend.test",
            "r3@batchsend.test",
            "r4@batchsend.test",
            "r5@batchsend.test",
            "r6@batchsend.test",
          ],
        },
      },
    });
    const statusMap = new Map(updatedRecips.map((r) => [r.email, r.deliveryStatus]));
    expect(statusMap.get("r2@batchsend.test")).toBe("DELIVERED");
    expect(statusMap.get("r3@batchsend.test")).toBe("OPENED");
    expect(statusMap.get("r4@batchsend.test")).toBe("CLICKED");
    expect(statusMap.get("r5@batchsend.test")).toBe("BOUNCED");
    expect(statusMap.get("r6@batchsend.test")).toBe("COMPLAINED");

    await page.getByTestId("logout-button").click();

    // 5. Staff submits second mail including unsubscribed (r1) + bounced (r5) + fresh address -> skipped next time
    await loginWithEmailOtp(page, staffEmail, staffPw);
    await expect(page).toHaveURL(/\/staff$/);
    const followUpRes = await page.request.post("/api/staff/mails", {
      data: {
        action: "SUBMIT",
        scope: "EXTERNAL",
        type: "follow-up",
        subject: "Suppression Check Follow-Up",
        body: "Should skip unsubscribed and bounced.",
        recipients: [
          { email: "r1@batchsend.test", name: "R1", company: "Org" },
          { email: "r5@batchsend.test", name: "R5", company: "Org" },
          { email: "fresh@batchsend.test", name: "Fresh", company: "Org" },
        ],
      },
    });
    expect(followUpRes.status()).toBe(201);
    const followUpMail = (await followUpRes.json()).mail;
    await page.getByTestId("logout-button").click();

    await loginWithEmailOtp(page, mgrEmail, mgrPw);
    await expect(page).toHaveURL(/\/manager$/);
    await page.getByTestId(`queue-item-${followUpMail.id}`).click();
    await page.getByTestId("mgr-approve-btn").click();

    await expect
      .poll(
        async () => {
          const m = await prisma.mail.findUnique({ where: { id: followUpMail.id } });
          return m?.status;
        },
        { timeout: 15000 },
      )
      .toBe(MailStatus.SENT);

    const followUpRecips = await prisma.recipient.findMany({
      where: { mailId: followUpMail.id },
    });
    const fuMap = new Map(followUpRecips.map((r) => [r.email, r]));
    expect(fuMap.get("r1@batchsend.test")?.deliveryStatus).toBe("SKIPPED_SUPPRESSED");
    expect(fuMap.get("r5@batchsend.test")?.deliveryStatus).toBe("SKIPPED_SUPPRESSED");
    expect(fuMap.get("fresh@batchsend.test")?.deliveryStatus).toBe("SENT");

    await page.getByTestId("logout-button").click();

    // 6. HR lowers dailySendCap to 10 (already exceeded today) -> next mail fails/held back with visible reason
    await loginWithEmailOtp(page, hrEmail, hrPw);
    await expect(page).toHaveURL(/\/hr$/);
    await page.getByTestId("hr-daily-cap-input").fill("10");
    await page.getByTestId("hr-save-delivery-btn").click();
    await expect(page.getByTestId("hr-delivery-notice")).toBeVisible();
    await page.getByTestId("logout-button").click();

    await loginWithEmailOtp(page, staffEmail, staffPw);
    await expect(page).toHaveURL(/\/staff$/);
    const heldRes = await page.request.post("/api/staff/mails", {
      data: {
        action: "SUBMIT",
        scope: "EXTERNAL",
        type: "follow-up",
        subject: "Daily Cap Held Back Mail",
        body: "Should be held back by daily cap.",
        recipients: [{ email: "another@batchsend.test", name: "Another", company: "Org" }],
      },
    });
    expect(heldRes.status()).toBe(201);
    const heldMail = (await heldRes.json()).mail;
    await page.getByTestId("logout-button").click();

    await loginWithEmailOtp(page, mgrEmail, mgrPw);
    await expect(page).toHaveURL(/\/manager$/);
    await page.getByTestId(`queue-item-${heldMail.id}`).click();
    await page.getByTestId("mgr-approve-btn").click();

    await expect
      .poll(
        async () => {
          const m = await prisma.mail.findUnique({ where: { id: heldMail.id } });
          return m?.status;
        },
        { timeout: 15000 },
      )
      .toBe(MailStatus.FAILED);

    await page.getByTestId("logout-button").click();

    // Staff sees visible notSentReason in My mails!
    await loginWithEmailOtp(page, staffEmail, staffPw);
    await page.getByTestId("tab-mails").click();
    await expect(page.getByTestId(`mail-status-${heldMail.id}`)).toHaveText("FAILED");
    await expect(page.getByTestId(`mail-reason-${heldMail.id}`)).toContainText("daily send cap");
    await page.getByTestId(`open-mail-${heldMail.id}`).click();
    await expect(page.getByTestId("detail-not-sent-reason")).toContainText("daily send cap");
    await page.getByTestId("logout-button").click();

    // 7. HR raises cap & enables Test mode -> sends single email to test address
    await loginWithEmailOtp(page, hrEmail, hrPw);
    await expect(page).toHaveURL(/\/hr$/);
    await page.getByTestId("hr-daily-cap-input").fill("5000");
    await page.getByTestId("hr-test-mode-checkbox").check();
    await page.getByTestId("hr-test-email-input").fill("qa-test@quantumq.io");
    await page.getByTestId("hr-save-delivery-btn").click();
    await expect(page.getByTestId("hr-delivery-notice")).toBeVisible();
    await page.getByTestId("logout-button").click();

    await loginWithEmailOtp(page, staffEmail, staffPw);
    await expect(page).toHaveURL(/\/staff$/);
    const tmRes = await page.request.post("/api/staff/mails", {
      data: {
        action: "SUBMIT",
        scope: "EXTERNAL",
        type: "follow-up",
        subject: "Test Mode Dispatch",
        body: "Should only go to qa-test@quantumq.io",
        recipients: [
          { email: "ext1@client.test", name: "C1", company: "Client" },
          { email: "ext2@client.test", name: "C2", company: "Client" },
        ],
      },
    });
    expect(tmRes.status()).toBe(201);
    const tmMail = (await tmRes.json()).mail;
    await page.getByTestId("logout-button").click();

    await loginWithEmailOtp(page, mgrEmail, mgrPw);
    await expect(page).toHaveURL(/\/manager$/);
    await page.getByTestId(`queue-item-${tmMail.id}`).click();
    await page.getByTestId("mgr-approve-btn").click();

    await expect
      .poll(
        async () => {
          const m = await prisma.mail.findUnique({ where: { id: tmMail.id } });
          return m?.status;
        },
        { timeout: 15000 },
      )
      .toBe(MailStatus.SENT);

    const testBoxRes = await page.request.get("/api/dev/mailbox?to=qa-test@quantumq.io");
    const testBox = await testBoxRes.json();
    expect(
      (testBox.messages as Array<{ subject: string }>).some((m) =>
        m.subject.includes("[TEST MODE · 2 recipient(s)] Test Mode Dispatch"),
      ),
    ).toBe(true);
  });
});
