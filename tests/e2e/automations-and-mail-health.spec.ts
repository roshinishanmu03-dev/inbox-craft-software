import { test, expect, type Page } from "@playwright/test";
import { PrismaClient, Role } from "@prisma/client";
import { hashSecret } from "../../src/lib/crypto";
import { signAutomationWebhookPayload } from "../../src/lib/webhook-keys";

const prisma = new PrismaClient();
const E2E_PASSWORD = "InboxCraft!2026";

async function loginWithEmailOtp(page: Page, email: string, password: string) {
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
  await page.getByTestId("otp-input").fill(otpMsg.metadata.code as string);
  await page.getByTestId("otp-submit").click();
  await expect(page).toHaveURL(/\/(hr|manager|staff|root)$/);
}

async function createCompanyWithUsers(slug: string, domain: string) {
  const pwHash = await hashSecret(E2E_PASSWORD);
  const company = await prisma.company.create({
    data: {
      name: `Co ${slug}`,
      slug,
      domain,
      settings: { create: { timezone: "UTC", dkimSelector: "resend", dailySendCap: 5000 } },
    },
  });
  const [hr, manager, staff] = await Promise.all([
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
        email: `staff@${domain}`,
        name: `Staff ${slug}`,
        passwordHash: pwHash,
        role: Role.STAFF,
        companyId: company.id,
        mustChangePassword: false,
      },
    }),
  ]);
  await prisma.mailTypeRule.createMany({
    data: [
      { companyId: company.id, type: "follow-up", level: "MANAGER" },
      { companyId: company.id, type: "invoice reminder", level: "MANAGER" },
      { companyId: company.id, type: "legal or compliance", level: "HR" },
      { companyId: company.id, type: "team report", level: "MANAGER" },
    ],
  });
  return { company, hr, manager, staff };
}

test.describe("Prompt 8: Automation Engine (all roles & triggers) & Company Mail Health", () => {
  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  test("scheduled & signed-webhook automations follow approval rules, event trigger fires, and /mail-health shows real DNS, >3% warning & suppression manager", async ({
    page,
    browser,
  }) => {
    test.setTimeout(60000);
    const uid = `${Date.now()}`;
    const tenantA = await createCompanyWithUsers(`eng-a-${uid}`, `enga-${uid}.local`);
    const tenantB = await createCompanyWithUsers(`eng-b-${uid}`, `engb-${uid}.local`);

    // 1. Staff creates scheduled EXTERNAL automation in Studio -> WAITING_MANAGER, toggles OFF/ON, checks run history
    await loginWithEmailOtp(page, tenantA.staff.email, E2E_PASSWORD);
    await page.getByTestId("tab-automations").click();

    await page.getByTestId("studio-preset-select").selectOption("STAFF_FOLLOW_UP");
    await page.getByTestId("studio-name-input").fill(`Staff Scheduled ${uid}`);
    await page.getByTestId("studio-trigger-select").selectOption("SCHEDULE");
    await page.getByTestId("studio-cron-input").fill("0 9 * * 1");
    await page.getByTestId("studio-recipient-email").fill(`prospect.${uid}@client.example`);
    await page.getByTestId("studio-run-now-checkbox").check();
    await page.getByTestId("studio-create-btn").click();
    await expect(page).toHaveURL(/\/mails\/[^/]+$/);
    await expect(page.getByTestId("mail-page-send-state")).toContainText(
      "Waiting for Manager approval",
    );

    const staffAuto = await prisma.automation.findFirstOrThrow({
      where: { companyId: tenantA.company.id, name: `Staff Scheduled ${uid}` },
    });
    await expect(page.getByTestId(`studio-next-run-${staffAuto.id}`)).not.toHaveText("On trigger");
    await expect(page.getByTestId(`studio-runs-${staffAuto.id}`)).toContainText("SUCCESS");

    // On/off switch works and persists
    await page.getByTestId(`studio-toggle-${staffAuto.id}`).click();
    await expect(page.getByTestId(`studio-status-${staffAuto.id}`)).toHaveText("OFF");
    await expect(page.getByTestId(`studio-run-${staffAuto.id}`)).toBeDisabled();
    await page.getByTestId(`studio-toggle-${staffAuto.id}`).click();
    await expect(page.getByTestId(`studio-status-${staffAuto.id}`)).toHaveText("ON");

    // Security: Staff blocked on server from /mail-health & HR endpoints
    expect((await page.request.get("/api/hr/mail-health")).status()).toBe(403);
    expect((await page.request.get("/api/hr/webhook-keys")).status()).toBe(403);
    await page.goto("/mail-health");
    await expect(page).toHaveURL(/\/forbidden$/);

    // 2. Manager creates HR-level external scheduled automation -> goes to WAITING_HR
    const mgrCtx = await browser.newContext();
    const mgrPage = await mgrCtx.newPage();
    await loginWithEmailOtp(mgrPage, tenantA.manager.email, E2E_PASSWORD);
    await mgrPage.getByTestId("mgr-tab-automations").click();

    await mgrPage.getByTestId("studio-preset-select").selectOption("MANAGER_WEEKLY_TEAM_REPORT");
    await mgrPage.getByTestId("studio-name-input").fill(`Mgr HR-level Auto ${uid}`);
    await mgrPage.getByTestId("studio-scope-select").selectOption("EXTERNAL");
    await mgrPage.getByTestId("studio-mail-type-select").selectOption("legal or compliance");
    await mgrPage.getByTestId("studio-audience-select").selectOption("CUSTOM_RECIPIENTS");
    await mgrPage.getByTestId("studio-recipient-email").fill(`counsel.${uid}@partner.example`);
    await mgrPage.getByTestId("studio-run-now-checkbox").check();
    await mgrPage.getByTestId("studio-create-btn").click();
    await expect(mgrPage).toHaveURL(/\/mails\/[^/]+$/);
    await expect(mgrPage.getByTestId("mail-page-send-state")).toContainText(
      "Waiting for HR approval",
    );
    await mgrCtx.close();

    // 3. HR creates: (a) Signed Webhook automation + API key, (b) EVENT NEW_EMPLOYEE_ADDED onboarding automation
    await page.goto("/staff");
    await page.getByRole("button", { name: "Sign out" }).click();
    await loginWithEmailOtp(page, tenantA.hr.email, E2E_PASSWORD);
    await expect(page).toHaveURL(/\/hr$/);
    await page.getByTestId("hr-tab-automations").click();

    // Generate Webhook API key
    await page.getByTestId("webhook-key-name-input").fill(`Zapier ${uid}`);
    await page.getByTestId("webhook-key-create-btn").click();
    await expect(page.getByTestId("webhook-key-revealed")).toBeVisible();
    const keyCodes = await page
      .getByTestId("webhook-key-revealed")
      .locator("code")
      .allTextContents();
    const apiKeyPrefix = keyCodes[1]!.trim();
    const signingSecret = keyCodes[2]!.trim();

    // Create Webhook-triggered INTERNAL announcement automation
    await page.getByTestId("studio-preset-select").selectOption("HR_FESTIVAL_ANNOUNCEMENT");
    await page.getByTestId("studio-name-input").fill(`Webhook Announcement ${uid}`);
    await page.getByTestId("studio-trigger-select").selectOption("WEBHOOK");
    await page.getByTestId("studio-scope-select").selectOption("INTERNAL");
    await page.getByTestId("studio-audience-select").selectOption("ALL_EMPLOYEES");
    await page.getByTestId("studio-run-now-checkbox").uncheck();
    await page.getByTestId("studio-create-btn").click();
    await expect(page.getByTestId("studio-notice")).toContainText("saved (WEBHOOK)");

    const whAuto = await prisma.automation.findFirstOrThrow({
      where: { companyId: tenantA.company.id, name: `Webhook Announcement ${uid}` },
    });

    // Reject unsigned / invalid webhook (401)
    const badWh = await page.request.post("/api/webhooks/automations", {
      headers: { "x-api-key": apiKeyPrefix, "x-webhook-signature": "t=1,v1=invalid" },
      data: { automationId: whAuto.id },
    });
    expect(badWh.status()).toBe(401);

    // Send valid signed webhook -> creates INTERNAL mail (SENT directly)
    const whBody = JSON.stringify({ automationId: whAuto.id });
    const signedWh = signAutomationWebhookPayload({ rawBody: whBody, signingSecret });
    const goodWh = await page.request.post("/api/webhooks/automations", {
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKeyPrefix,
        "x-webhook-signature": signedWh.signature,
        "x-webhook-timestamp": signedWh.timestamp,
      },
      data: whBody,
    });
    expect(goodWh.ok()).toBeTruthy();
    const goodWhJson = await goodWh.json();
    expect(goodWhJson.runs[0].mailStatus).toBe("SENT");

    // Create HR Onboarding EVENT automation & add a new employee -> automatically fires!
    await page.getByTestId("studio-preset-select").selectOption("HR_ONBOARDING_SERIES");
    await page.getByTestId("studio-name-input").fill(`Onboarding Event ${uid}`);
    await page.getByTestId("studio-trigger-select").selectOption("EVENT");
    await page.getByTestId("studio-event-select").selectOption("NEW_EMPLOYEE_ADDED");
    await page.getByTestId("studio-run-now-checkbox").uncheck();
    await page.getByTestId("studio-create-btn").click();

    await page.getByTestId("hr-add-name").fill(`New Hire ${uid}`);
    await page.getByTestId("hr-add-email").fill(`newhire.${uid}@enga-${uid}.local`);
    await page.getByTestId("hr-add-submit").click();
    await expect(page.getByTestId("hr-one-time-password")).toBeVisible();

    const onboardingMail = await prisma.mail.findFirst({
      where: {
        companyId: tenantA.company.id,
        recipients: { some: { email: `newhire.${uid}@enga-${uid}.local` } },
      },
    });
    expect(onboardingMail?.status).toBe("SENT");

    // 4. Mail Health page (/mail-health): real DNS results, >3% bounce warning, suppression list CRUD
    // Seed a bounced recipient on tenantA so bounceRate > 3%
    const sampleMail = await prisma.mail.create({
      data: {
        companyId: tenantA.company.id,
        authorId: tenantA.hr.id,
        scope: "EXTERNAL",
        type: "follow-up",
        subject: "Health Bounce Sample",
        body: "Body",
        recipientCount: 2,
        status: "SENT",
      },
    });
    await prisma.recipient.createMany({
      data: [
        {
          companyId: tenantA.company.id,
          mailId: sampleMail.id,
          email: `ok.${uid}@client.example`,
          deliveryStatus: "DELIVERED",
        },
        {
          companyId: tenantA.company.id,
          mailId: sampleMail.id,
          email: `bounced.${uid}@client.example`,
          deliveryStatus: "BOUNCED",
        },
      ],
    });

    await page.goto("/mail-health");
    await expect(page.getByTestId("health-rate-warning")).toBeVisible();

    // Check real DNS on gmail.com (real SPF & DMARC records returned live!)
    await page.getByTestId("health-domain-input").fill("gmail.com");
    await page.getByTestId("health-check-dns-btn").click();
    await expect(page.getByTestId("health-notice")).toContainText("gmail.com");
    await expect(page.getByTestId("dns-status-spf")).toHaveText("PASS");
    await expect(page.getByTestId("dns-status-dmarc")).toHaveText(/PASS|WARN/);

    // Check missing DNS domain -> shows FAIL + What to fix
    await page.getByTestId("health-domain-input").fill("missing-dns-record.invalid");
    await page.getByTestId("health-check-dns-btn").click();
    await expect(page.getByTestId("dns-status-spf")).toHaveText("FAIL");
    await expect(page.getByTestId("dns-card-spf")).toContainText("What to fix:");

    // Suppression list add & remove
    await page.getByTestId("suppression-add-email").fill(`suppressed.${uid}@client.example`);
    await page.getByTestId("suppression-add-reason").fill("DO_NOT_MAIL");
    await page.getByTestId("suppression-add-btn").click();
    await expect(page.getByTestId("suppression-table")).toContainText(
      `suppressed.${uid}@client.example`,
    );

    const supEntry = await prisma.suppressionEntry.findFirstOrThrow({
      where: { companyId: tenantA.company.id, email: `suppressed.${uid}@client.example` },
    });
    await page.getByTestId(`suppression-remove-${supEntry.id}`).click();
    await expect(page.getByTestId(`suppression-row-${supEntry.id}`)).toHaveCount(0);

    // 5. Wrong-company isolation: Tenant B HR cannot access Tenant A's automations
    const hrBCtx = await browser.newContext();
    const hrBPage = await hrBCtx.newPage();
    await loginWithEmailOtp(hrBPage, tenantB.hr.email, E2E_PASSWORD);
    const crossTrigger = await hrBPage.request.post(`/api/automations/${whAuto.id}/trigger`);
    expect([403, 404]).toContain(crossTrigger.status());
    await hrBCtx.close();
  });
});
