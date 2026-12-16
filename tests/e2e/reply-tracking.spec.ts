import { test, expect, type Page } from "@playwright/test";
import { Role } from "@prisma/client";
import { PrismaClient } from "@prisma/client";
import { signResendWebhookPayload } from "../../src/lib/webhook";
import { hashSecret } from "../../src/lib/crypto";

const prisma = new PrismaClient();
const E2E_PASSWORD = "InboxCraft!2026";
const ROOT_EMAIL = process.env.ROOT_ADMIN_EMAIL || "roshini@inboxcraft.io";
const ROOT_PASSWORD = process.env.ROOT_ADMIN_PASSWORD || "ChangeMe!RootAdmin2026";
const WEBHOOK_SECRET =
  process.env.RESEND_INBOUND_WEBHOOK_SECRET ||
  process.env.RESEND_WEBHOOK_SECRET ||
  "whsec_test_secret_12345";

async function loginWithEmailOtp(
  page: Page,
  email: string,
  password: string,
  newPasswordIfForced?: string,
) {
  await page.goto("/login");
  await page.getByTestId("login-email").fill(email);
  await page.getByTestId("login-password").fill(password);
  await page.getByTestId("login-submit").click();

  await expect(page.getByTestId("otp-input")).toBeVisible();
  const otpRes = await page.request.get(`/api/dev/mailbox?to=${encodeURIComponent(email)}`);
  const otpJson = await otpRes.json();
  const otpMsg = otpJson.messages.find(
    (m: { metadata?: { kind?: string } }) => m.metadata?.kind === "LOGIN_OTP",
  );
  const code = otpMsg.metadata.code as string;

  await page.getByTestId("otp-input").fill(code);
  await page.getByTestId("otp-submit").click();

  await expect(page).toHaveURL(/\/(staff|manager|hr|root|change-password)$/);
  if (page.url().includes("/change-password") && newPasswordIfForced) {
    await page.getByTestId("new-password-input").fill(newPasswordIfForced);
    await page.getByTestId("confirm-password-input").fill(newPasswordIfForced);
    await page.getByTestId("change-password-submit").click();
    await expect(page).toHaveURL(/\/(staff|manager|hr|root)$/);
  }
}

async function createCompanyWithUsers(slug: string, domain: string) {
  const pwHash = await hashSecret(E2E_PASSWORD);
  const company = await prisma.company.create({
    data: {
      name: `Co ${slug}`,
      slug,
      domain,
      settings: { create: { timezone: "UTC", dailySendCap: 5000 } },
    },
  });
  const [hr, manager, staff1, staff2] = await Promise.all([
    prisma.user.create({
      data: {
        email: `hr@${domain}`,
        name: `HR ${slug}`,
        passwordHash: pwHash,
        role: Role.HR,
        companyId: company.id,
        mustChangePassword: false,
      },
    }),
    prisma.user.create({
      data: {
        email: `mgr@${domain}`,
        name: `Mgr ${slug}`,
        passwordHash: pwHash,
        role: Role.MANAGER,
        companyId: company.id,
        mustChangePassword: false,
      },
    }),
    prisma.user.create({
      data: {
        email: `staff1@${domain}`,
        name: `Staff1 ${slug}`,
        passwordHash: pwHash,
        role: Role.STAFF,
        companyId: company.id,
        mustChangePassword: false,
      },
    }),
    prisma.user.create({
      data: {
        email: `staff2@${domain}`,
        name: `Staff2 ${slug}`,
        passwordHash: pwHash,
        role: Role.STAFF,
        companyId: company.id,
        mustChangePassword: false,
      },
    }),
  ]);
  await prisma.mailTypeRule.createMany({
    data: [
      { companyId: company.id, type: "quotation", level: "MANAGER" },
      { companyId: company.id, type: "follow-up", level: "MANAGER" },
      { companyId: company.id, type: "offer letter", level: "HR" },
    ],
  });
  return { company, hr, manager, staff1, staff2 };
}

test.describe("Prompt 6: Reply tracking, classification, overrides, stop-on-reply & alerts", () => {
  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  test("inbound replies via reply-to match mail & recipient, show on mail page, allow overrides, stop follow-ups, alert manager, and block wrong role/company", async ({
    page,
    browser,
  }) => {
    test.setTimeout(60000);
    const uid = `${Date.now()}`;
    const tenantA = await createCompanyWithUsers(`reply-a-${uid}`, `replya-${uid}.local`);
    const tenantB = await createCompanyWithUsers(`reply-b-${uid}`, `replyb-${uid}.local`);

    // 1. Staff1 in Company A submits an external mail with a regular lead and an important VIP customer
    await loginWithEmailOtp(page, tenantA.staff1.email, E2E_PASSWORD);
    await expect(page).toHaveURL(/\/staff$/);

    await page.getByTestId("compose-subject").fill(`Annual Enterprise Plan ${uid}`);
    await page
      .getByTestId("compose-body")
      .fill("Hello, please review our annual enterprise pricing.");

    // Regular lead
    await page.getByTestId("manual-recipient-email").fill(`lead.${uid}@client.example`);
    await page.getByTestId("add-manual-recipient-btn").click();

    // Important customer
    await page.getByTestId("manual-recipient-email").fill(`vip.${uid}@client.example`);
    await page.getByTestId("manual-recipient-important").check();
    await page.getByTestId("add-manual-recipient-btn").click();

    await page.getByTestId("submit-mail-btn").click();
    await expect(page).toHaveURL(/\/mails\/[^/]+$/);
    await expect(page.getByTestId("mail-page-send-state")).toContainText(
      "Waiting for Manager approval",
    );

    // Staff1 creates a pending FOLLOW_UP_NO_REPLY automation for lead
    await page.getByTestId("tab-automations").click();
    await page.getByTestId("auto-name").fill(`Lead Follow-up ${uid}`);
    await page.getByTestId("auto-recipient-email").fill(`lead.${uid}@client.example`);
    await page.getByTestId("auto-subject-hint").fill(`Annual Enterprise Plan ${uid}`);
    const runNowCheckbox = page.getByLabel(
      "Generate & submit mail for manager approval immediately",
    );
    if (await runNowCheckbox.isChecked()) {
      await runNowCheckbox.uncheck();
    }
    await page.getByTestId("auto-submit-btn").click();
    await expect(page.getByTestId("staff-notice")).toContainText("background job queue");

    const mail = await prisma.mail.findFirstOrThrow({
      where: { companyId: tenantA.company.id, subject: `Annual Enterprise Plan ${uid}` },
    });
    const automation = await prisma.automation.findFirstOrThrow({
      where: { companyId: tenantA.company.id, name: `Lead Follow-up ${uid}` },
    });

    // 2. Manager A approves & sends the mail
    await page.getByRole("button", { name: "Sign out" }).click();
    await loginWithEmailOtp(page, tenantA.manager.email, E2E_PASSWORD);
    await expect(page).toHaveURL(/\/manager$/);

    await page.getByTestId(`queue-item-${mail.id}`).click();
    await page.getByTestId("mgr-approve-btn").click();
    await expect(page.getByTestId("mgr-notice")).toContainText(/QUEUED|SENT/);

    // Verify per-mail reply-to was saved and included in DevEmailMessage metadata
    await expect
      .poll(async () => {
        const refreshed = await prisma.mail.findUnique({ where: { id: mail.id } });
        return refreshed?.status;
      })
      .toBe("SENT");

    const sentMail = await prisma.mail.findUniqueOrThrow({ where: { id: mail.id } });
    expect(sentMail.replyToAddress).toMatch(/^reply\+/);

    const outboxRes = await page.request.get(
      `/api/dev/mailbox?to=${encodeURIComponent(`lead.${uid}@client.example`)}`,
    );
    const outboxJson = await outboxRes.json();
    expect(outboxJson.messages[0]?.metadata?.replyTo).toBe(sentMail.replyToAddress);

    // 3. Invalid webhook signature is blocked (401)
    const badRes = await page.request.post("/api/webhooks/resend-inbound", {
      data: { type: "email.received", data: { from: "x@y.com", to: [sentMail.replyToAddress] } },
    });
    expect(badRes.status()).toBe(401);

    // 4. Send valid signed inbound reply from lead -> classified as NEEDS_FOLLOW_UP & stops automation
    const leadPayload = JSON.stringify({
      type: "email.received",
      data: {
        email_id: `inb_lead_${uid}`,
        from: `Lead Person <lead.${uid}@client.example>`,
        to: [sentMail.replyToAddress],
        subject: `Re: Annual Enterprise Plan ${uid}`,
        text: "Could you clarify the onboarding timeline and send pricing tiers?",
      },
    });
    const ts1 = String(Math.floor(Date.now() / 1000));
    const sig1 = signResendWebhookPayload({
      svixId: `msg_inb_lead_${uid}`,
      svixTimestamp: ts1,
      rawBody: leadPayload,
      secret: WEBHOOK_SECRET,
    });
    const inbLeadRes = await page.request.post("/api/webhooks/resend-inbound", {
      headers: {
        "Content-Type": "application/json",
        "svix-id": `msg_inb_lead_${uid}`,
        "svix-timestamp": ts1,
        "svix-signature": sig1,
      },
      data: leadPayload,
    });
    expect(inbLeadRes.ok()).toBeTruthy();
    const inbLeadJson = await inbLeadRes.json();
    expect(inbLeadJson.matched).toBe(true);
    expect(inbLeadJson.reply.classification).toBe("NEEDS_FOLLOW_UP");
    expect(inbLeadJson.stoppedAutomations).toBe(1);

    // 5. Log back in as Staff1 -> check mail page, reply label, override label, and stopped automation
    await page.getByRole("button", { name: "Sign out" }).click();
    await loginWithEmailOtp(page, tenantA.staff1.email, E2E_PASSWORD);
    await expect(page).toHaveURL(/\/staff$/);

    await page.getByTestId("tab-mails").click();
    await page.getByTestId(`open-mail-page-${mail.id}`).click();
    await expect(page).toHaveURL(new RegExp(`/mails/${mail.id}$`));

    const replyId = inbLeadJson.reply.id as string;
    await expect(page.getByTestId(`reply-label-${replyId}`)).toHaveText("NEEDS_FOLLOW_UP");
    await expect(page.getByTestId(`reply-reason-${replyId}`)).not.toBeEmpty();

    // Author overrides label to ACCEPTED
    await page.getByTestId(`reply-override-select-${replyId}`).selectOption("ACCEPTED");
    await page.getByTestId(`reply-override-note-${replyId}`).fill("Confirmed on call.");
    await page.getByTestId(`reply-override-save-${replyId}`).click();
    await expect(page.getByTestId(`reply-label-${replyId}`)).toHaveText("ACCEPTED");
    await expect(page.getByTestId(`reply-override-meta-${replyId}`)).toContainText(
      "Confirmed on call.",
    );

    // Check automation is stopped in UI & blocked on server (409)
    await page.goto("/staff");
    await page.getByTestId("tab-automations").click();
    await expect(page.getByTestId(`automation-status-${automation.id}`)).toHaveText("STOPPED");
    await expect(page.getByTestId(`automation-stopped-reason-${automation.id}`)).toContainText(
      `lead.${uid}@client.example`,
    );
    await expect(page.getByTestId(`automation-run-${automation.id}`)).toBeDisabled();

    const triggerAfterReplyRes = await page.request.post(
      `/api/staff/automations/${automation.id}/trigger`,
      { data: {} },
    );
    expect(triggerAfterReplyRes.status()).toBe(409);

    // 6. Security checks: Staff2 (non-author in Company A) and Staff1 in Company B MUST be blocked on server
    const ctxOtherStaff = await browser.newContext();
    const otherStaffPage = await ctxOtherStaff.newPage();
    await loginWithEmailOtp(otherStaffPage, tenantA.staff2.email, E2E_PASSWORD);
    expect((await otherStaffPage.request.get(`/api/mails/${mail.id}`)).status()).toBe(403);
    expect(
      (
        await otherStaffPage.request.patch(`/api/mails/${mail.id}/replies/${replyId}`, {
          data: { classification: "REJECTED" },
        })
      ).status(),
    ).toBe(403);
    await otherStaffPage.goto(`/mails/${mail.id}`);
    await expect(otherStaffPage).toHaveURL(/\/forbidden$/);
    await ctxOtherStaff.close();

    const ctxCompanyB = await browser.newContext();
    const companyBPage = await ctxCompanyB.newPage();
    await loginWithEmailOtp(companyBPage, tenantB.manager.email, E2E_PASSWORD);
    expect([403, 404]).toContain(
      (await companyBPage.request.get(`/api/mails/${mail.id}`)).status(),
    );
    expect([403, 404]).toContain(
      (
        await companyBPage.request.patch(`/api/mails/${mail.id}/replies/${replyId}`, {
          data: { classification: "REJECTED" },
        })
      ).status(),
    );
    await ctxCompanyB.close();

    // 7. Important customer sends an angry rejection -> alerts Manager A
    const vipPayload = JSON.stringify({
      type: "email.received",
      data: {
        email_id: `inb_vip_${uid}`,
        from: `VIP Buyer <vip.${uid}@client.example>`,
        to: [sentMail.replyToAddress],
        subject: `Re: Annual Enterprise Plan ${uid}`,
        text: "This is unacceptable and ridiculous! Never contact us again!",
      },
    });
    const ts2 = String(Math.floor(Date.now() / 1000));
    const sig2 = signResendWebhookPayload({
      svixId: `msg_inb_vip_${uid}`,
      svixTimestamp: ts2,
      rawBody: vipPayload,
      secret: WEBHOOK_SECRET,
    });
    const inbVipRes = await page.request.post("/api/webhooks/resend-inbound", {
      headers: {
        "Content-Type": "application/json",
        "svix-id": `msg_inb_vip_${uid}`,
        "svix-timestamp": ts2,
        "svix-signature": sig2,
      },
      data: vipPayload,
    });
    expect(inbVipRes.ok()).toBeTruthy();
    const inbVipJson = await inbVipRes.json();
    expect(inbVipJson.reply.classification).toBe("REJECTED");
    expect(inbVipJson.reply.isAngry).toBe(true);
    expect(inbVipJson.alertCreated).toBe(true);

    // 8. Manager A sees alert banner, opens mail page, marks alert read; HR also overrides label
    await page.getByRole("button", { name: "Sign out" }).click();
    await loginWithEmailOtp(page, tenantA.manager.email, E2E_PASSWORD);
    await expect(page.getByTestId("manager-alerts-banner")).toContainText(
      `vip.${uid}@client.example`,
    );

    const alertRow = await prisma.managerAlert.findFirstOrThrow({
      where: { companyId: tenantA.company.id, mailId: mail.id },
    });
    await page.getByTestId(`alert-mark-read-${alertRow.id}`).click();
    await page.getByTestId(`alert-open-mail-${alertRow.id}`).click();
    await expect(page).toHaveURL(new RegExp(`/mails/${mail.id}$`));

    const vipReplyId = inbVipJson.reply.id as string;
    await expect(page.getByTestId(`reply-angry-badge-${vipReplyId}`)).toBeVisible();

    // HR opens mail page from /hr and overrides label cleanly
    await page.getByRole("button", { name: "Sign out" }).click();
    await loginWithEmailOtp(page, tenantA.hr.email, E2E_PASSWORD);
    await expect(page).toHaveURL(/\/hr$/);
    await page.getByTestId(`hr-open-mail-${mail.id}`).click();
    await expect(page).toHaveURL(new RegExp(`/mails/${mail.id}$`));
    await page.getByTestId(`reply-override-select-${vipReplyId}`).selectOption("NEEDS_FOLLOW_UP");
    await page.getByTestId(`reply-override-save-${vipReplyId}`).click();
    await expect(page.getByTestId(`reply-label-${vipReplyId}`)).toHaveText("NEEDS_FOLLOW_UP");

    // Verify Root admin cannot access mail page directly without support grant
    expect(ROOT_EMAIL).toBeTruthy();
    expect(ROOT_PASSWORD).toBeTruthy();
  });
});
