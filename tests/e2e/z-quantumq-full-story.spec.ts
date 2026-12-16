import "dotenv/config";
import { expect, test, type Page } from "@playwright/test";
import * as OTPAuth from "otpauth";
import { PrismaClient } from "@prisma/client";
import { hashSecret } from "../../src/lib/crypto";
import { seedAnalyticsDataset } from "../../src/lib/seed-analytics-data";

const prisma = new PrismaClient();
const STORY_PW = "QuantumStory!2026";
const ROOT_EMAIL = (process.env.ROOT_ADMIN_EMAIL || "roshini@inboxcraft.io").trim().toLowerCase();
const ROOT_PASSWORD = process.env.ROOT_ADMIN_PASSWORD || "ChangeMe!RootAdmin2026";
const TEMP_ROOT_TOTP_SECRET = "JBSWY3DPEHPK3PXP";

async function loginWithEmailOtp(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByTestId("login-email").fill(email);
  await page.getByTestId("login-password").fill(password);
  await page.getByTestId("login-submit").click();

  await expect(page.getByTestId("otp-input")).toBeVisible();
  const otpRes = await page.request.get(`/api/dev/mailbox?to=${encodeURIComponent(email)}`);
  expect(otpRes.ok()).toBeTruthy();
  const otpJson = await otpRes.json();
  const otpMsg = (otpJson.messages as Array<{ metadata?: { kind?: string; code?: string } }>).find(
    (m) => m.metadata?.kind === "LOGIN_OTP" && m.metadata?.code,
  );
  if (!otpMsg?.metadata?.code) {
    throw new Error(`No LOGIN_OTP found for ${email}`);
  }
  await page.getByTestId("otp-input").fill(otpMsg.metadata.code);
  await page.getByTestId("otp-submit").click();
}

async function loginRootWithTotp(
  page: Page,
  email: string,
  password: string,
  secretBase32: string,
) {
  await loginWithEmailOtp(page, email, password);
  await expect(page.getByTestId("totp-input")).toBeVisible();
  const totp = new OTPAuth.TOTP({
    issuer: "Inbox Craft",
    label: email,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secretBase32),
  });
  await page.getByTestId("totp-input").fill(totp.generate());
  await page.getByTestId("totp-submit").click();
  await expect(page).toHaveURL(/\/root$/);
}

test.describe.serial("Full QuantumQ End-to-End SaaS Story", () => {
  const staffEmail = "chithritha@quantumq.io";
  const managerEmail = "aakash@quantumq.io";
  const hrEmail = "dhilip@quantumq.io";

  let quantumqId = "";
  let prevRootState: {
    totpSecret: string | null;
    totpEnabled: boolean;
    passwordHash: string;
  } | null = null;

  test.beforeAll(async () => {
    const quantumq = await prisma.company.findUniqueOrThrow({ where: { slug: "quantumq" } });
    quantumqId = quantumq.id;

    // Ensure QuantumQ is active and has enough quota for full story + 2,050 analytics day
    await prisma.company.update({
      where: { id: quantumqId },
      data: {
        isActive: true,
        plan: "GROWTH",
        maxUsers: 100,
        monthlyEmailLimit: 50000,
      },
    });

    const storyHash = await hashSecret(STORY_PW);
    await prisma.user.updateMany({
      where: { email: { in: [staffEmail, managerEmail, hrEmail] } },
      data: {
        passwordHash: storyHash,
        mustChangePassword: false,
        failedLoginAttempts: 0,
        lockedUntil: null,
        status: "ACTIVE",
      },
    });

    const rootUser = await prisma.user.findUniqueOrThrow({ where: { email: ROOT_EMAIL } });
    prevRootState = {
      totpSecret: rootUser.totpSecret,
      totpEnabled: rootUser.totpEnabled,
      passwordHash: rootUser.passwordHash,
    };

    const rootHash = await hashSecret(ROOT_PASSWORD);
    await prisma.user.update({
      where: { id: rootUser.id },
      data: {
        passwordHash: rootHash,
        totpSecret: TEMP_ROOT_TOTP_SECRET,
        totpEnabled: true,
        failedLoginAttempts: 0,
        lockedUntil: null,
        mustChangePassword: false,
      },
    });
  });

  test.afterAll(async () => {
    if (prevRootState) {
      await prisma.user
        .update({
          where: { email: ROOT_EMAIL },
          data: {
            totpSecret: prevRootState.totpSecret,
            totpEnabled: prevRootState.totpEnabled,
            passwordHash: prevRootState.passwordHash,
          },
        })
        .catch(() => undefined);
    }
    if (quantumqId) {
      await prisma.company
        .update({ where: { id: quantumqId }, data: { isActive: true } })
        .catch(() => undefined);
    }
    await prisma.$disconnect();
  });

  test("complete QuantumQ lifecycle: staff generate -> manager approve -> HR note loop -> leave -> HR announcement -> 2,050-mail analytics -> root admin change request & suspend", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const runTag = Date.now();
    const mgrApprovedSubject = `Q4 Partner Follow-up (${runTag})`;
    const hrMailSubject = `Formal Offer Letter (${runTag})`;
    const leaveReason = `QuantumQ Annual Break (${runTag})`;
    const announcementTitle = `QuantumQ Town Hall (${runTag})`;
    const crTitle = `Enterprise Throughput Request (${runTag})`;

    // =========================================================================
    // 1. STAFF (Chithritha): compose + generate follow-up, HR-level offer letter, leave mail, change request
    // =========================================================================
    await loginWithEmailOtp(page, staffEmail, STORY_PW);
    await expect(page).toHaveURL(/\/staff$/);

    // Check mobile width on /staff
    await page.setViewportSize({ width: 375, height: 812 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    ).toBe(false);
    await page.setViewportSize({ width: 1280, height: 800 });

    // Mail 1: MANAGER-level external follow-up generated via UI
    await page.getByTestId("compose-scope").selectOption("EXTERNAL");
    await page.getByTestId("compose-type").selectOption("follow-up");
    await page.getByTestId("compose-purpose").fill("Follow up on Q4 deployment");
    await page.getByTestId("compose-recipient-company").fill("PartnerCorp");
    await page.getByTestId("compose-contact").fill("Maya");
    await page.getByTestId("compose-keypoints").fill("Confirm timeline\nShare next milestones");
    await page.getByTestId("generate-mail-btn").click();
    await expect(page.getByTestId("compose-subject")).not.toHaveValue("");
    await page.getByTestId("compose-subject").fill(mgrApprovedSubject);
    await page.getByTestId("manual-recipient-email").fill("maya@partnercorp.example");
    await page.getByTestId("add-manual-recipient-btn").click();
    await page.getByTestId("submit-mail-btn").click();
    await expect(page).toHaveURL(/\/mails\/[^/]+$/);
    await expect(page.getByTestId("mail-page-send-state")).toContainText(
      "Waiting for Manager approval",
    );

    // Mail 2: HR-level offer letter external mail submitted to manager
    await page.goto("/staff");
    await page.waitForLoadState("networkidle");
    await page.getByTestId("tab-compose").click();
    await page.getByTestId("compose-scope").selectOption("EXTERNAL");
    await page.getByTestId("compose-type").selectOption("offer letter");
    await page.getByTestId("compose-subject").fill(hrMailSubject);
    await page
      .getByTestId("compose-body")
      .fill("Dear Alex,\n\nWe are excited to extend an offer at QuantumQ.\n\nBest,\nChithritha");
    await page.getByTestId("manual-recipient-email").fill("alex.candidate@example.com");
    await page.getByTestId("add-manual-recipient-btn").click();
    await page.getByTestId("submit-mail-btn").click();
    await expect(page).toHaveURL(/\/mails\/[^/]+$/);
    await expect(page.getByTestId("mail-page-send-state")).toContainText(
      "Waiting for Manager approval",
    );

    // File a Leave Request -> generates direct internal mail to Manager + HR
    await page.goto("/staff");
    await page.waitForLoadState("networkidle");
    await page.getByTestId("tab-leave").click();
    await page.getByTestId("leave-start-date").fill("2026-12-20");
    await page.getByTestId("leave-end-date").fill("2026-12-22");
    await page.getByTestId("leave-reason").fill(leaveReason);
    await page.getByTestId("leave-submit-btn").click();
    await expect(page.getByTestId("staff-notice")).toContainText(/leave request submitted/i);

    // Submit a platform Change Request to Roshini
    await page.getByTestId("nav-change-requests").click();
    await expect(page).toHaveURL(/\/change-requests$/);
    await page.setViewportSize({ width: 375, height: 812 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    ).toBe(false);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByTestId("cr-title-input").fill(crTitle);
    await page.getByTestId("cr-details-input").fill("Requesting upgrade to Enterprise tier.");
    await page.getByTestId("cr-submit-btn").click();
    await expect(page.getByTestId("cr-list")).toContainText(crTitle);

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login/);

    // =========================================================================
    // 2. MANAGER (Aakash): approves follow-up, escalates offer letter to HR, approves leave
    // =========================================================================
    await loginWithEmailOtp(page, managerEmail, STORY_PW);
    await expect(page).toHaveURL(/\/manager$/);

    await page.setViewportSize({ width: 375, height: 812 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    ).toBe(false);
    await page.setViewportSize({ width: 1280, height: 800 });

    // Approve Mail 1 (follow-up)
    const mail1 = await prisma.mail.findFirstOrThrow({
      where: { companyId: quantumqId, subject: mgrApprovedSubject },
    });
    const mail2 = await prisma.mail.findFirstOrThrow({
      where: { companyId: quantumqId, subject: hrMailSubject },
    });

    await page.getByTestId(`queue-item-${mail1.id}`).click();
    await page.getByTestId("mgr-approve-btn").click();
    await expect(page.getByTestId("mgr-notice")).toContainText(/approved|queued|sent/i);

    // Server enforcement: Manager CANNOT directly approve HR-level offer letter
    const illegalMgrApprove = await page.request.post(`/api/manager/queue/${mail2.id}/decision`, {
      data: { action: "APPROVE" },
    });
    expect(illegalMgrApprove.status()).toBe(403);

    // Escalate HR-level offer letter to HR
    await page.getByTestId(`queue-item-${mail2.id}`).click();
    await expect(page.getByTestId("needs-hr-badge")).toBeVisible();
    await page.getByTestId("mgr-review-note").fill("Please verify compensation terms in offer.");
    await page.getByTestId("mgr-request-hr-btn").click();
    await expect(page.getByTestId("mgr-notice")).toContainText(/HR/i);

    // Approve Chithritha's Leave Request
    const leaveReq = await prisma.leaveRequest.findFirstOrThrow({
      where: { companyId: quantumqId, reason: leaveReason },
    });
    await page.getByTestId("mgr-tab-leave").click();
    await page.getByTestId(`toggle-leave-mail-${leaveReq.id}`).click();
    await page
      .getByTestId(`in-mail-leave-note-${leaveReq.id}`)
      .fill("Approved — enjoy your break!");
    await page.getByTestId(`in-mail-approve-leave-${leaveReq.id}`).click();
    await expect(page.getByTestId(`leave-status-${leaveReq.id}`)).toHaveText("APPROVED");

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login/);

    // =========================================================================
    // 3. HR (Dhilip Kumar): sends HR note back (note loop), approves after resubmit, publishes announcement
    // =========================================================================
    await loginWithEmailOtp(page, hrEmail, STORY_PW);
    await expect(page).toHaveURL(/\/hr$/);

    await page.setViewportSize({ width: 375, height: 812 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    ).toBe(false);
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.getByTestId("hr-tab-queue").click();
    await expect(page.getByTestId(`hr-queue-item-${mail2.id}`)).toBeVisible();
    await page
      .getByTestId(`hr-queue-note-${mail2.id}`)
      .fill("HR Note: Include exact start date Jan 5, 2027.");
    await page.getByTestId(`hr-changes-btn-${mail2.id}`).click();
    await expect(page.getByTestId("hr-analytics-notice")).toContainText(/note/i);

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login/);

    // Author (Chithritha) sees HR note and resubmits updated body -> Manager re-escalates -> HR approves!
    await loginWithEmailOtp(page, staffEmail, STORY_PW);
    await expect(page).toHaveURL(/\/staff$/);
    await page.getByTestId("tab-mails").click();
    await page.getByTestId(`open-mail-${mail2.id}`).click();
    await expect(page.getByTestId("mail-note-thread")).toContainText("Jan 5, 2027");
    await page
      .getByTestId("detail-edit-body")
      .fill("Dear Alex,\n\nStart date: Jan 5, 2027. Welcome to QuantumQ!\n\nBest,\nChithritha");
    await page.getByTestId("detail-resubmit-note").fill("Added start date per HR note.");
    await page.getByTestId("detail-resubmit-btn").click();
    await expect(page.getByTestId("detail-mail-status")).toHaveText("WAITING_MANAGER");
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login/);

    await loginWithEmailOtp(page, managerEmail, STORY_PW);
    await page.getByTestId(`queue-item-${mail2.id}`).click();
    await page.getByTestId("mgr-review-note").fill("Updated by staff — forwarding back to HR.");
    await page.getByTestId("mgr-request-hr-btn").click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login/);

    // Seed 2,050-mail day in QuantumQ for analytics verification on a dedicated analytics date ("2026-12-10")
    await seedAnalyticsDataset({
      companyId: quantumqId,
      targetDate: "2026-12-10",
    });

    await loginWithEmailOtp(page, hrEmail, STORY_PW);
    await expect(page).toHaveURL(/\/hr$/);

    // Final HR approval of offer letter
    await page.getByTestId("hr-tab-queue").click();
    await expect(page.getByTestId(`hr-queue-item-${mail2.id}`)).toBeVisible();
    await page.getByTestId(`hr-approve-btn-${mail2.id}`).click();
    await expect(page.getByTestId("hr-analytics-notice")).toContainText(/HR approved/i);

    // HR publishes company-wide announcement
    await page.getByTestId("hr-tab-governance").click();
    await page.getByTestId("hr-ann-title").fill(announcementTitle);
    await page
      .getByTestId("hr-ann-body")
      .fill("Join our QuantumQ Year-End Town Hall this Friday at 4 PM.");
    await page.getByTestId("hr-ann-publish-btn").click();
    await expect(page.getByTestId("hr-announcements-list")).toContainText(announcementTitle);

    // HR views 2,050-mail Daily Report for 2026-12-10
    await page.getByTestId("hr-tab-daily").click();
    await page.getByTestId("daily-report-date-input").fill("2026-12-10");
    await expect(page.getByTestId("high-volume-alert")).toBeVisible();
    await expect(page.getByTestId("daily-total-mails")).toContainText("2050");

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login/);

    // =========================================================================
    // 4. ROOT ADMIN (Roshini): Change-Request Inbox, Plan Usage, Suspend & Reactivate
    // =========================================================================
    await loginRootWithTotp(page, ROOT_EMAIL, ROOT_PASSWORD, TEMP_ROOT_TOTP_SECRET);

    await page.setViewportSize({ width: 375, height: 812 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    ).toBe(false);
    await page.setViewportSize({ width: 1280, height: 800 });

    // Verify QuantumQ plan usage & Change Request Inbox
    await page.getByTestId("select-company-quantumq").click();
    await expect(page.getByTestId("company-usage-users")).toBeVisible();
    await expect(page.getByTestId("company-usage-emails")).toBeVisible();

    const crRow = await prisma.changeRequest.findFirstOrThrow({
      where: { companyId: quantumqId, title: crTitle },
    });
    await expect(page.getByTestId(`root-cr-item-${crRow.id}`)).toBeVisible();
    await page
      .getByTestId(`root-cr-note-input-${crRow.id}`)
      .fill("Upgraded QuantumQ to Enterprise.");
    await page.getByTestId(`root-cr-done-${crRow.id}`).click();
    await expect(page.getByTestId(`root-cr-status-${crRow.id}`)).toHaveText("DONE");

    // Upgrade QuantumQ plan on Root Console
    await page.getByTestId("root-plan-select").selectOption("ENTERPRISE");
    await page.getByTestId("root-save-plan-btn").click();
    await expect(page.getByTestId("root-notice")).toContainText("ENTERPRISE");

    // Suspend QuantumQ -> verify blocked login -> Reactivate
    await page.getByTestId("toggle-company-suspend-btn").click();
    await expect(page.getByTestId("selected-company-active-badge")).toHaveText("SUSPENDED");

    const suspendedLogin = await page.request.post("/api/auth/login", {
      data: { email: staffEmail, password: STORY_PW },
    });
    expect(suspendedLogin.status()).toBe(403);
    expect((await suspendedLogin.json()).error).toContain("suspended");

    await page.getByTestId("toggle-company-suspend-btn").click();
    await expect(page.getByTestId("selected-company-active-badge")).toHaveText("ACTIVE");
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login/);

    // =========================================================================
    // 5. STAFF confirms announcement read, leave APPROVED, & Change-Request DONE notification
    // =========================================================================
    await loginWithEmailOtp(page, staffEmail, STORY_PW);
    await expect(page).toHaveURL(/\/staff$/);

    // Unread Change Request notification badge visible in AppShell
    await expect(page.getByTestId("change-request-badge")).toBeVisible();

    // Mark announcement read
    const annRow = await prisma.announcement.findFirstOrThrow({
      where: { companyId: quantumqId, title: announcementTitle },
    });
    await expect(page.getByTestId(`announcement-item-${annRow.id}`)).toBeVisible();
    await page.getByTestId(`announcement-mark-read-${annRow.id}`).click();
    await expect(page.getByTestId(`announcement-read-badge-${annRow.id}`)).toBeVisible();

    // Check Change Request DONE + note + mark notification read
    await page.getByTestId("nav-change-requests").click();
    await expect(page.getByTestId(`cr-status-${crRow.id}`)).toHaveText("DONE");
    await expect(page.getByTestId(`cr-root-note-${crRow.id}`)).toContainText(
      "Upgraded QuantumQ to Enterprise.",
    );
    await page.getByTestId(`cr-mark-seen-${crRow.id}`).click();
    await expect(page.getByTestId(`cr-mark-seen-${crRow.id}`)).toBeHidden();
  });
});
