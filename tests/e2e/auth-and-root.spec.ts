import "dotenv/config";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import * as OTPAuth from "otpauth";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const ROOT_EMAIL = process.env.ROOT_ADMIN_EMAIL || "roshini@inboxcraft.io";
const ROOT_PASSWORD = process.env.ROOT_ADMIN_PASSWORD || "Roshini!Root2026#Admin";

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

async function fetchLatestResetUrl(request: APIRequestContext, email: string): Promise<string> {
  const res = await request.get(`/api/dev/mailbox?to=${encodeURIComponent(email)}`);
  expect(res.ok()).toBeTruthy();
  const data = await res.json();
  const msg = (data.messages as Array<{ metadata?: { kind?: string; resetUrl?: string } }>).find(
    (m) => m.metadata?.kind === "PASSWORD_RESET" && m.metadata?.resetUrl,
  );
  if (!msg?.metadata?.resetUrl) {
    throw new Error(`No PASSWORD_RESET link found in dev mailbox for ${email}`);
  }
  return msg.metadata.resetUrl;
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

test.describe.serial("Inbox Craft Prompt 1 & 2 E2E Flows", () => {
  let rootTotpSecret = "";
  let rootRecoveryCodes: string[] = [];
  let quantumqId = "";
  let nebulaHrPassword = "";
  let nebulaManagerPassword = "";
  let nebulaStaffPassword = "";

  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  test("health endpoint, light/dark toggle, and mobile layout on /login", async ({
    page,
    request,
  }) => {
    const healthRes = await request.get("/health");
    expect(healthRes.status()).toBe(200);
    const health = await healthRes.json();
    expect(health.status).toBe("ok");
    expect(health.database).toBe("connected");

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/login");
    await expect(page.getByTestId("login-email")).toBeVisible();

    // Verify no horizontal overflow at mobile width
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);

    // Theme toggle switches color-scheme meta tag
    const initialScheme = await page.locator('meta[name="color-scheme"]').getAttribute("content");
    await page.getByTestId("theme-toggle").click();
    const updatedScheme = await page.locator('meta[name="color-scheme"]').getAttribute("content");
    expect(updatedScheme).not.toBe(initialScheme);
  });

  test("ROOT_ADMIN lockout after 3 wrong attempts, first-login TOTP enrollment, recovery codes, and new-device alert", async ({
    page,
  }) => {
    const rootUser = await prisma.user.findUniqueOrThrow({
      where: { email: ROOT_EMAIL.toLowerCase() },
      select: { id: true },
    });
    await prisma.recoveryCode.deleteMany({
      where: { userId: rootUser.id },
    });
    await prisma.user.update({
      where: { email: ROOT_EMAIL.toLowerCase() },
      data: {
        totpSecret: null,
        totpEnabled: false,
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });

    // Attempt 3 wrong passwords -> locks for 15 min (HTTP 423)
    await page.goto("/login");
    for (let i = 0; i < 3; i++) {
      await page.getByTestId("login-email").fill(ROOT_EMAIL);
      await page.getByTestId("login-password").fill("WrongRootPassword!");
      await page.getByTestId("login-submit").click();
      await expect(page.getByTestId("auth-error")).toBeVisible();
    }
    await expect(page.getByTestId("auth-error")).toContainText(/locked/i);

    // Clear lock in DB to proceed with valid ROOT_ADMIN login test
    await prisma.user.update({
      where: { email: ROOT_EMAIL.toLowerCase() },
      data: { failedLoginAttempts: 0, lockedUntil: null },
    });

    await loginWithEmailOtp(page, ROOT_EMAIL, ROOT_PASSWORD);

    // First login should prompt TOTP_SETUP with QR, Base32 secret, and 8 recovery codes
    await expect(page.getByTestId("totp-secret")).toBeVisible();
    rootTotpSecret = (await page.getByTestId("totp-secret").innerText()).trim();
    const codeItems = await page.getByTestId("recovery-codes-list").locator("li").allInnerTexts();
    expect(codeItems).toHaveLength(8);
    rootRecoveryCodes = codeItems.map((c) => c.trim());

    const totp = new OTPAuth.TOTP({
      issuer: "Inbox Craft",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(rootTotpSecret),
    });
    await page.getByTestId("totp-input").fill(totp.generate());
    await page.getByTestId("totp-submit").click();

    await expect(page).toHaveURL(/\/root$/);
    await expect(page.getByTestId("current-role-badge")).toHaveText("ROOT_ADMIN");

    // Verify new device alert email was sent
    const mailRes = await page.request.get(`/api/dev/mailbox?to=${encodeURIComponent(ROOT_EMAIL)}`);
    const mailbox = await mailRes.json();
    const alertEmail = (mailbox.messages as Array<{ metadata?: { kind?: string } }>).find(
      (m) => m.metadata?.kind === "NEW_DEVICE_ALERT",
    );
    expect(alertEmail).toBeTruthy();

    // Verify seeded QuantumQ appears and mail contents are locked (403)
    await expect(page.getByTestId("company-row-quantumq")).toBeVisible();
    await page.getByTestId("select-company-quantumq").click();
    await expect(page.getByTestId("support-access-blocked-notice")).toBeVisible();

    const quantumq = await prisma.company.findUnique({ where: { slug: "quantumq" } });
    expect(quantumq).not.toBeNull();
    quantumqId = quantumq!.id;

    const blockedMailsRes = await page.request.get(`/api/root/companies/${quantumqId}/mails`);
    expect(blockedMailsRes.status()).toBe(403);
  });

  test("Root Console: create company, add HR/Manager/Staff, 1-click role change, deactivate/reactivate, reset password", async ({
    page,
  }) => {
    // Re-authenticate as ROOT_ADMIN using a one-time recovery code to also prove recovery codes work!
    await page.goto("/login");
    await page.getByTestId("login-email").fill(ROOT_EMAIL);
    await page.getByTestId("login-password").fill(ROOT_PASSWORD);
    await page.getByTestId("login-submit").click();
    await expect(page.getByTestId("otp-input")).toBeVisible();
    const otp = await fetchLatestEmailOtp(page.request, ROOT_EMAIL);
    await page.getByTestId("otp-input").fill(otp);
    await page.getByTestId("otp-submit").click();

    await expect(page.getByTestId("toggle-recovery-code")).toBeVisible();
    await page.getByTestId("toggle-recovery-code").click();
    await page.getByTestId("totp-input").fill(rootRecoveryCodes[0]!);
    await page.getByTestId("totp-submit").click();
    await expect(page).toHaveURL(/\/root$/);

    await prisma.company.deleteMany({ where: { slug: "nebula-works" } });

    // Create company Nebula Works
    await page.getByTestId("create-company-name").fill("Nebula Works");
    await page.getByTestId("create-company-domain").fill("nebula.io");
    await page.getByTestId("create-company-submit").click();
    await expect(page.getByTestId("company-row-nebula-works")).toBeVisible();
    await expect(page.getByTestId("root-notice")).toContainText("Nebula Works");

    // Create HR user
    await page.getByTestId("root-add-user-name").fill("Priya Nair");
    await page.getByTestId("root-add-user-email").fill("priya@nebula.io");
    await page.getByTestId("root-new-user-role-HR").click();
    await page.getByTestId("root-add-user-submit").click();
    await expect(page.getByTestId("one-time-password-value")).toBeVisible();
    nebulaHrPassword = (await page.getByTestId("one-time-password-value").innerText()).trim();

    // Create Manager user
    await page.getByTestId("root-add-user-name").fill("Rohan Mehta");
    await page.getByTestId("root-add-user-email").fill("rohan@nebula.io");
    await page.getByTestId("root-new-user-role-MANAGER").click();
    await page.getByTestId("root-add-user-submit").click();
    await expect(page.getByTestId("one-time-password-value")).toBeVisible();
    nebulaManagerPassword = (await page.getByTestId("one-time-password-value").innerText()).trim();

    // Create Staff user
    await page.getByTestId("root-add-user-name").fill("Sam Verma");
    await page.getByTestId("root-add-user-email").fill("sam@nebula.io");
    await page.getByTestId("root-new-user-role-STAFF").click();
    await page.getByTestId("root-add-user-submit").click();
    await expect(page.getByTestId("one-time-password-value")).toBeVisible();
    nebulaStaffPassword = (await page.getByTestId("one-time-password-value").innerText()).trim();

    // 1-click role change on Sam (STAFF -> MANAGER -> STAFF)
    await page.getByTestId("role-btn-sam@nebula.io-MANAGER").click();
    await expect(page.getByTestId("root-notice")).toContainText("MANAGER");
    await page.getByTestId("role-btn-sam@nebula.io-STAFF").click();
    await expect(page.getByTestId("root-notice")).toContainText("STAFF");

    // Deactivate Rohan -> verify deactivated login is blocked, then reactivate Rohan
    await page.getByTestId("toggle-status-rohan@nebula.io").click();
    await expect(page.getByTestId("root-notice")).toContainText("deactivated");

    const blockedLoginRes = await page.request.post("/api/auth/login", {
      data: { email: "rohan@nebula.io", password: nebulaManagerPassword },
    });
    expect(blockedLoginRes.status()).toBe(403);

    await page.getByTestId("toggle-status-rohan@nebula.io").click();
    await expect(page.getByTestId("root-notice")).toContainText("active");

    // Check mobile viewport on /root has no horizontal overflow
    await page.setViewportSize({ width: 375, height: 812 });
    const rootOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(rootOverflow).toBe(false);
    await page.setViewportSize({ width: 1280, height: 720 });

    // Admin reset password on Sam
    await page.getByTestId("reset-pw-sam@nebula.io").click();
    await expect(page.getByTestId("one-time-password-value")).toBeVisible();
    nebulaStaffPassword = (await page.getByTestId("one-time-password-value").innerText()).trim();

    // Sign out
    await page.getByTestId("logout-button").click();
    await expect(page).toHaveURL(/\/login/);
  });

  test("HR forced password change, own-company user creation, support access toggle, and server-side RBAC/cross-company blocking", async ({
    page,
  }) => {
    await loginWithEmailOtp(page, "priya@nebula.io", nebulaHrPassword);

    // Forced password change on first login
    await expect(page).toHaveURL(/\/change-password$/);

    // Trying to skip straight to /hr before changing password redirects back
    await page.goto("/hr");
    await expect(page).toHaveURL(/\/change-password$/);

    const newHrPw = "PriyaSecure!2026";
    await page.getByTestId("current-password").fill(nebulaHrPassword);
    await page.getByTestId("new-password").fill(newHrPw);
    await page.getByTestId("confirm-password").fill(newHrPw);
    await page.getByTestId("change-password-submit").click();

    await expect(page).toHaveURL(/\/hr$/);
    await expect(page.getByTestId("current-role-badge")).toHaveText("HR");

    // HR can add STAFF and MANAGER inside own company
    await page.getByTestId("hr-add-name").fill("Asha Pillai");
    await page.getByTestId("hr-add-email").fill("asha@nebula.io");
    await page.getByTestId("hr-role-STAFF").click();
    await page.getByTestId("hr-add-submit").click();
    await expect(page.getByTestId("hr-one-time-password")).toBeVisible();
    await expect(page.getByTestId("hr-team-table")).toContainText("Asha Pillai");

    // HR CANNOT see QuantumQ users (tenant isolation in HR list)
    await expect(page.getByTestId("hr-team-table")).not.toContainText("Dhilip Kumar");

    // Server-side block: HR cannot add user to another company (QuantumQ)
    const crossCompanyRes = await page.request.post("/api/hr/users", {
      data: {
        name: "Intruder",
        email: "intruder@quantumq.io",
        role: "STAFF",
        companyId: quantumqId,
      },
    });
    expect(crossCompanyRes.status()).toBe(403);

    // Server-side block: HR cannot create ROOT_ADMIN or HR role
    const escalateRes = await page.request.post("/api/hr/users", {
      data: {
        name: "Fake Root",
        email: "fakeroot@nebula.io",
        role: "ROOT_ADMIN",
      },
    });
    expect(escalateRes.status()).toBe(400);

    // Server-side block: HR cannot access /api/root/companies or /root
    const rootApiRes = await page.request.get("/api/root/companies");
    expect(rootApiRes.status()).toBe(403);
    await page.goto("/root");
    await expect(page).toHaveURL(/\/forbidden$/);

    // Back to /hr and toggle support access ON
    await page.goto("/hr");
    await page.setViewportSize({ width: 375, height: 812 });
    const hrOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hrOverflow).toBe(false);
    await page.setViewportSize({ width: 1280, height: 720 });

    await page.getByTestId("hr-support-access-toggle").click();
    await expect(page.getByTestId("hr-support-access-toggle")).toContainText(
      "Revoke support access",
    );

    await page.getByTestId("logout-button").click();
    await expect(page).toHaveURL(/\/login/);

    // Root admin can now view Nebula Works mails when support access is granted, and it is logged
    await loginWithEmailOtp(page, ROOT_EMAIL, ROOT_PASSWORD);
    const totp = new OTPAuth.TOTP({
      issuer: "Inbox Craft",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(rootTotpSecret),
    });
    await page.getByTestId("totp-input").fill(totp.generate());
    await page.getByTestId("totp-submit").click();
    await expect(page).toHaveURL(/\/root$/);

    await page.getByTestId("select-company-nebula-works").click();
    await expect(page.getByTestId("load-support-mails")).toBeVisible();
    await page.getByTestId("load-support-mails").click();
    await expect(page.getByTestId("support-mails-list")).toBeVisible();
    await expect(page.getByTestId("company-audit-logs")).toContainText("SUPPORT_MAIL_VIEWED");

    await page.getByTestId("logout-button").click();
    await expect(page).toHaveURL(/\/login/);
  });

  test("MANAGER and STAFF first-login password change, role homes, wrong-role blocks, forgot/reset single-use link, and inactivity logout", async ({
    page,
  }) => {
    // Manager login
    await loginWithEmailOtp(page, "rohan@nebula.io", nebulaManagerPassword);
    await expect(page).toHaveURL(/\/change-password$/);
    const newMgrPw = "RohanSecure!2026";
    await page.getByTestId("current-password").fill(nebulaManagerPassword);
    await page.getByTestId("new-password").fill(newMgrPw);
    await page.getByTestId("confirm-password").fill(newMgrPw);
    await page.getByTestId("change-password-submit").click();
    await expect(page).toHaveURL(/\/manager$/);

    // Manager blocked from /hr and /root
    expect((await page.request.get("/api/hr/users")).status()).toBe(403);
    expect((await page.request.get("/api/root/companies")).status()).toBe(403);
    await page.goto("/hr");
    await expect(page).toHaveURL(/\/forbidden$/);

    await page.goto("/manager");
    await page.getByTestId("logout-button").click();

    // Staff login
    await loginWithEmailOtp(page, "sam@nebula.io", nebulaStaffPassword);
    await expect(page).toHaveURL(/\/change-password$/);
    const newStaffPw = "SamSecure!2026";
    await page.getByTestId("current-password").fill(nebulaStaffPassword);
    await page.getByTestId("new-password").fill(newStaffPw);
    await page.getByTestId("confirm-password").fill(newStaffPw);
    await page.getByTestId("change-password-submit").click();
    await expect(page).toHaveURL(/\/staff$/);

    // Staff blocked from /manager, /hr, /root
    expect((await page.request.get("/api/hr/users")).status()).toBe(403);
    await page.goto("/manager");
    await expect(page).toHaveURL(/\/forbidden$/);

    // Simulate inactivity timeout in DB -> session API returns 401 and page redirects to /login
    const samUser = await prisma.user.findUnique({ where: { email: "sam@nebula.io" } });
    await prisma.session.updateMany({
      where: { userId: samUser!.id },
      data: { lastActivityAt: new Date(Date.now() - 60 * 60 * 1000) },
    });
    const sessionRes = await page.request.get("/api/auth/session");
    expect(sessionRes.status()).toBe(401);
    await page.goto("/staff");
    await expect(page).toHaveURL(/\/login/);

    // Forgot & Reset Password (single-use link)
    await page.goto("/forgot-password");
    await page.getByTestId("forgot-email").fill("sam@nebula.io");
    await page.getByTestId("forgot-submit").click();
    await expect(page.getByTestId("forgot-status")).toBeVisible();

    const resetUrl = await fetchLatestResetUrl(page.request, "sam@nebula.io");
    await page.goto(resetUrl);
    await page.getByTestId("reset-new-password").fill("SamReset!2026#New");
    await page.getByTestId("reset-confirm-password").fill("SamReset!2026#New");
    await page.getByTestId("reset-submit").click();
    await expect(page).toHaveURL(/\/login\?reason=reset/);

    // Reusing the same reset link must fail
    await page.goto(resetUrl);
    await page.getByTestId("reset-new-password").fill("SamReset!2026#Reuse");
    await page.getByTestId("reset-confirm-password").fill("SamReset!2026#Reuse");
    await page.getByTestId("reset-submit").click();
    await expect(page.getByTestId("reset-error")).toContainText(/used|invalid|expired/i);

    // Reusing the already-used recovery code for ROOT_ADMIN must fail
    await loginWithEmailOtp(page, ROOT_EMAIL, ROOT_PASSWORD);
    await page.getByTestId("toggle-recovery-code").click();
    await page.getByTestId("totp-input").fill(rootRecoveryCodes[0]!);
    await page.getByTestId("totp-submit").click();
    await expect(page.getByTestId("auth-error")).toContainText(/invalid|used/i);
  });
});
