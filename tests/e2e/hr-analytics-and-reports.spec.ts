import { test, expect, type Page } from "@playwright/test";
import { Role, PrismaClient } from "@prisma/client";
import { hashSecret } from "../../src/lib/crypto";
import { seedAnalyticsDataset } from "../../src/lib/seed-analytics-data";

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

async function createAnalyticsCompany(slug: string, domain: string) {
  const pwHash = await hashSecret(E2E_PASSWORD);
  const company = await prisma.company.create({
    data: {
      name: `Analytics Co ${slug}`,
      slug,
      domain,
      settings: {
        create: {
          timezone: "UTC",
          dailySendCap: 5000,
          highVolumeAlertThreshold: 1000,
        },
      },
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
      { companyId: company.id, type: "quotation", level: "MANAGER" },
    ],
  });

  return { company, hr, manager, staff };
}

test.describe("Prompt 7: HR Analytics, 2,000-Mail Daily Report, CSV & Report Sharing", () => {
  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  test("2,050-mail day analytics, daily report drilldown, CSV export, weekly summary, and revocable sharing with RBAC", async ({
    page,
    browser,
  }) => {
    test.setTimeout(60000);
    const uid = `${Date.now()}`;
    const todayUtc = new Date().toISOString().slice(0, 10);

    const tenantA = await createAnalyticsCompany(`ana-a-${uid}`, `ana-a-${uid}.local`);
    const tenantB = await createAnalyticsCompany(`ana-b-${uid}`, `ana-b-${uid}.local`);

    // Seed 2,050 mails on todayUtc for tenantA
    const seeded = await seedAnalyticsDataset({
      companyId: tenantA.company.id,
      targetDate: todayUtc,
      mailCount: 2050,
    });

    // 1. HR logs in -> sees Analytics KPIs (External & Internal views), sends weekly summary, inspects 2,050-mail Daily Report
    await loginWithEmailOtp(page, tenantA.hr.email, E2E_PASSWORD);
    await expect(page).toHaveURL(/\/hr$/);

    await expect(page.getByTestId("kpi-sent")).toHaveText(String(seeded.sentEmails));
    await expect(page.getByTestId("kpi-bounced")).toHaveText(String(seeded.bouncedEmails));
    await expect(page.getByTestId("kpi-opened")).toHaveText(String(seeded.openedEmails));
    await expect(page.getByTestId("kpi-replied")).toHaveText(String(seeded.repliedEmails));
    await expect(page.getByTestId("internal-announcement-rate")).toContainText("%");

    // Switch External vs Internal views cleanly
    await page.getByTestId("analytics-scope-INTERNAL").click();
    await expect(page.getByTestId("internal-analytics-section")).toBeVisible();
    await page.getByTestId("analytics-scope-EXTERNAL").click();
    await page.getByTestId("analytics-scope-ALL").click();

    // CSV export endpoint returns valid CSV scoped to Company A
    const csvRes = await page.request.get(
      "/api/hr/reports/export?table=by_recipient_company&scope=ALL",
    );
    expect(csvRes.ok()).toBeTruthy();
    const csvText = await csvRes.text();
    expect(csvText).toContain("Recipient Company,Targeted,Sent");
    expect(csvText).toContain("Acme Corp");

    // Weekly summary email to HR
    await page.getByTestId("hr-weekly-summary-btn").click();
    await expect(page.getByTestId("hr-analytics-notice")).toContainText("Weekly HR summary sent");
    const hrMailRes = await page.request.get(
      `/api/dev/mailbox?to=${encodeURIComponent(tenantA.hr.email)}`,
    );
    const hrMailJson = await hrMailRes.json();
    expect(
      hrMailJson.messages.some(
        (m: { metadata?: { kind?: string } }) => m.metadata?.kind === "HR_WEEKLY_SUMMARY",
      ),
    ).toBe(true);

    // Daily report tab -> verify 2,050 mails numbers, high-volume alert, drill-down, and sharing
    await page.getByTestId("hr-tab-daily").click();
    await page.getByTestId("daily-report-date-input").fill(todayUtc);
    await expect(page.getByTestId("daily-total-mails")).toHaveText("2050 mails");
    await expect(page.getByTestId("daily-total-emails")).toHaveText("2050 emails");
    await expect(page.getByTestId("daily-sent-mails")).toHaveText(`${seeded.byStatus.SENT} mails`);
    await expect(page.getByTestId("high-volume-alert")).toContainText("2050 emails");
    await expect(page.getByTestId("whynotsent-mails-DRAFT")).toHaveText(
      String(seeded.byStatus.DRAFT),
    );

    // Click-through drill-down to mail list
    await page.getByTestId("drilldown-status-DRAFT").click();
    await expect(page.getByTestId("daily-drilldown-panel")).toBeVisible();

    // Share Daily Report with Manager ONLY (unshared to Staff)
    await page.getByTestId("hr-share-title-input").fill(`Mgr Only Daily ${uid}`);
    await page.getByTestId("hr-share-manager-checkbox").check();
    await page.getByTestId("hr-share-staff-checkbox").uncheck();
    await page.getByTestId("hr-share-submit-btn").click();
    await expect(page.getByTestId("hr-analytics-notice")).toContainText(
      `Shared "Mgr Only Daily ${uid}"`,
    );

    const shareRow = await prisma.reportShare.findFirstOrThrow({
      where: { companyId: tenantA.company.id, title: `Mgr Only Daily ${uid}` },
    });

    // 2. Manager can see shared report in Team numbers AND open /reports/shared/[id], but NOT HR endpoints
    const mgrCtx = await browser.newContext();
    const mgrPage = await mgrCtx.newPage();
    await loginWithEmailOtp(mgrPage, tenantA.manager.email, E2E_PASSWORD);
    expect((await mgrPage.request.get("/api/hr/analytics")).status()).toBe(403);
    expect((await mgrPage.request.get("/api/hr/reports/daily")).status()).toBe(403);

    await mgrPage.getByTestId("mgr-tab-numbers").click();
    await expect(mgrPage.getByTestId(`mgr-shared-report-${shareRow.id}`)).toBeVisible();
    await mgrPage.getByTestId(`mgr-open-shared-${shareRow.id}`).click();
    await expect(mgrPage).toHaveURL(new RegExp(`/reports/shared/${shareRow.id}$`));
    await expect(mgrPage.getByTestId("daily-total-mails")).toHaveText("2050 mails");
    await mgrCtx.close();

    // 3. Staff does NOT see Manager-only report and is blocked on server (403 -> /forbidden)
    const staffCtx = await browser.newContext();
    const staffPage = await staffCtx.newPage();
    await loginWithEmailOtp(staffPage, tenantA.staff.email, E2E_PASSWORD);
    await staffPage.getByTestId("tab-numbers").click();
    await expect(staffPage.getByTestId("staff-shared-reports-panel")).not.toContainText(
      `Mgr Only Daily ${uid}`,
    );
    expect((await staffPage.request.get(`/api/reports/shared/${shareRow.id}`)).status()).toBe(403);
    await staffPage.goto(`/reports/shared/${shareRow.id}`);
    await expect(staffPage).toHaveURL(/\/forbidden$/);

    // 4. HR revokes share -> Manager is now blocked on server too
    await page.getByTestId("hr-tab-shares").click();
    await page.getByTestId(`revoke-share-${shareRow.id}`).click();
    await expect(page.getByTestId(`hr-share-row-${shareRow.id}`)).toContainText("REVOKED");

    const mgrRevokedCtx = await browser.newContext();
    const mgrRevokedPage = await mgrRevokedCtx.newPage();
    await loginWithEmailOtp(mgrRevokedPage, tenantA.manager.email, E2E_PASSWORD);
    expect((await mgrRevokedPage.request.get(`/api/reports/shared/${shareRow.id}`)).status()).toBe(
      403,
    );
    await mgrRevokedPage.goto(`/reports/shared/${shareRow.id}`);
    await expect(mgrRevokedPage).toHaveURL(/\/forbidden$/);
    await mgrRevokedCtx.close();
    await staffCtx.close();

    // 5. Wrong-company HR (Company B) cannot see Company A numbers or shared report
    const hrBCtx = await browser.newContext();
    const hrBPage = await hrBCtx.newPage();
    await loginWithEmailOtp(hrBPage, tenantB.hr.email, E2E_PASSWORD);
    await expect(hrBPage.getByTestId("kpi-sent")).toHaveText("0");
    expect([403, 404]).toContain(
      (await hrBPage.request.get(`/api/reports/shared/${shareRow.id}`)).status(),
    );
    await hrBCtx.close();
  });
});
