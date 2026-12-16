import "dotenv/config";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { PrismaClient, Role, UserStatus } from "@prisma/client";
import argon2 from "argon2";

const prisma = new PrismaClient();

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

test.describe.serial("Prompt 4: Complete MANAGER Workspace E2E", () => {
  const staffEmail = "chithritha@quantumq.io";
  const staffPw = "ChithrithaMgrTest!2026";
  const mgrEmail = "aakash@quantumq.io";
  const mgrPw = "AakashMgrTest!2026";
  const hrEmail = "dhilip@quantumq.io";
  const hrPw = "DhilipMgrTest!2026";
  const secondMgrEmail = "meera.mgr@quantumq.io";

  test.beforeAll(async () => {
    const [sHash, mHash, hHash] = await Promise.all([
      argon2.hash(staffPw, { type: argon2.argon2id }),
      argon2.hash(mgrPw, { type: argon2.argon2id }),
      argon2.hash(hrPw, { type: argon2.argon2id }),
    ]);

    const quantumq = await prisma.company.findUniqueOrThrow({ where: { slug: "quantumq" } });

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

    await prisma.user.upsert({
      where: { email: secondMgrEmail },
      update: { status: UserStatus.ACTIVE, role: Role.MANAGER, mustChangePassword: false },
      create: {
        companyId: quantumq.id,
        email: secondMgrEmail,
        name: "Meera Manager",
        passwordHash: mHash,
        role: Role.MANAGER,
        status: UserStatus.ACTIVE,
        mustChangePassword: false,
      },
    });
  });

  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  test("wrong-role requests to /manager and /api/manager/* are blocked on server", async ({
    page,
  }) => {
    expect((await page.request.get("/api/manager/workspace")).status()).toBe(401);

    // Staff blocked from /manager and /api/manager/*
    await loginWithEmailOtp(page, staffEmail, staffPw);
    await expect(page).toHaveURL(/\/staff$/);
    expect((await page.request.get("/api/manager/workspace")).status()).toBe(403);
    await page.goto("/manager");
    await expect(page).toHaveURL(/\/forbidden$/);
    await page.goto("/staff");
    await page.getByTestId("logout-button").click();

    // HR blocked from /manager and /api/manager/*
    await loginWithEmailOtp(page, hrEmail, hrPw);
    await expect(page).toHaveURL(/\/hr$/);
    expect((await page.request.get("/api/manager/workspace")).status()).toBe(403);
    await page.goto("/manager");
    await expect(page).toHaveURL(/\/forbidden$/);
    await page.goto("/hr");
    await page.getByTestId("logout-button").click();
  });

  test("staff -> manager approve, HR-level server block & escalate, note loop, checks, 24h reminder, own mails, delegation, leave approval inside mail, team numbers, automations", async ({
    page,
  }) => {
    // 1. Staff creates 3 external mails + 1 leave request
    await loginWithEmailOtp(page, staffEmail, staffPw);
    await expect(page).toHaveURL(/\/staff$/);

    // Mail A: Clean MANAGER-level mail (follow-up)
    const mailARes = await page.request.post("/api/staff/mails", {
      data: {
        action: "SUBMIT",
        scope: "EXTERNAL",
        type: "follow-up",
        subject: "Q4 Follow Up Clean",
        body: "Hello Maya, following up on our discussion.",
        recipients: [{ email: "maya@acme.test", name: "Maya", company: "Acme" }],
      },
    });
    expect(mailARes.status()).toBe(201);
    const mailA = (await mailARes.json()).mail;

    // Mail B: MANAGER-level mail with spam word + unfilled placeholder + missing details
    const mailBRes = await page.request.post("/api/staff/mails", {
      data: {
        action: "SUBMIT",
        scope: "EXTERNAL",
        type: "quotation",
        subject: "Act now {{company}}",
        body: "Click here for [INSERT OFFER].",
        recipients: [{ email: "lead@prospect.test" }],
      },
    });
    expect(mailBRes.status()).toBe(201);
    const mailB = (await mailBRes.json()).mail;

    // Mail C: HR-level mail (offer letter) -> manager CANNOT approve
    const mailCRes = await page.request.post("/api/staff/mails", {
      data: {
        action: "SUBMIT",
        scope: "EXTERNAL",
        type: "offer letter",
        subject: "Offer Letter for Candidate",
        body: "We are pleased to offer you the position.",
        recipients: [{ email: "candidate@new.test", name: "Alex", company: "Candidate" }],
      },
    });
    expect(mailCRes.status()).toBe(201);
    const mailC = (await mailCRes.json()).mail;

    // Staff submits a leave request
    await page.getByTestId("tab-leave").click();
    await page.getByTestId("leave-start-date").fill("2026-12-28");
    await page.getByTestId("leave-end-date").fill("2026-12-29");
    await page.getByTestId("leave-reason").fill("Personal travel");
    await page.getByTestId("leave-submit-btn").click();
    await expect(page.getByTestId("leave-requests-table")).toContainText("Personal travel");

    // Backdate Mail A > 24h to trigger 24h waiting reminder banner
    await prisma.mail.update({
      where: { id: mailA.id },
      data: { updatedAt: new Date(Date.now() - 25 * 60 * 60 * 1000) },
    });

    await page.getByTestId("logout-button").click();

    // 2. Manager logs in and reviews queue
    await loginWithEmailOtp(page, mgrEmail, mgrPw);
    await expect(page).toHaveURL(/\/manager$/);

    // Mobile width check
    await page.setViewportSize({ width: 375, height: 812 });
    const mgrOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(mgrOverflow).toBe(false);
    await page.setViewportSize({ width: 1280, height: 720 });

    // 24h reminder banner visible & works
    await expect(page.getByTestId("waiting-24h-banner")).toBeVisible();
    await expect(page.getByTestId(`overdue-badge-${mailA.id}`)).toBeVisible();
    await page.getByTestId("send-24h-reminder-btn").click();
    await expect(page.getByTestId("mgr-notice")).toContainText("24-hour waiting reminder");

    // Approve Mail A -> queued with pg-boss and sent via engine
    await page.getByTestId(`queue-item-${mailA.id}`).click();
    await page.getByTestId("mgr-approve-btn").click();
    await expect(page.getByTestId("mgr-notice")).toContainText(/QUEUED|SENT|APPROVED/);

    // Inspect Mail B -> automatic checks warn on spam, placeholders, missing details -> send note
    await page.getByTestId(`queue-item-${mailB.id}`).click();
    await expect(page.getByTestId("auto-checks-box")).toContainText("act now");
    await expect(page.getByTestId("auto-checks-box")).toContainText("{{company}}");
    await expect(page.getByTestId("auto-checks-box")).toContainText("1 missing name");
    await page.getByTestId("mgr-review-note").fill("Remove spam wording and fill company name.");
    await page.getByTestId("mgr-request-changes-btn").click();
    await expect(page.getByTestId("mgr-notice")).toContainText("CHANGES_REQUESTED");

    // Inspect Mail C (HR-level) -> "This needs HR", no Approve button, server blocks direct APPROVE with 403
    await page.getByTestId(`queue-item-${mailC.id}`).click();
    await expect(page.getByTestId("needs-hr-badge")).toHaveText("This needs HR");
    await expect(page.getByTestId("mgr-approve-btn")).toHaveCount(0);

    const blockedHrApprove = await page.request.post(`/api/manager/queue/${mailC.id}/decision`, {
      data: { action: "APPROVE" },
    });
    expect(blockedHrApprove.status()).toBe(403);

    await page.getByTestId("mgr-review-note").fill("Escalating candidate offer to HR.");
    await page.getByTestId("mgr-request-hr-btn").click();
    await expect(page.getByTestId("mgr-notice")).toContainText("WAITING_HR");

    // Simulate HR adding a note and returning Mail C -> manager sees HR note
    const hrUser = await prisma.user.findUniqueOrThrow({ where: { email: hrEmail } });
    await prisma.$transaction([
      prisma.mail.update({ where: { id: mailC.id }, data: { status: "CHANGES_REQUESTED" } }),
      prisma.mailNote.create({
        data: {
          companyId: mailC.companyId,
          mailId: mailC.id,
          authorId: hrUser.id,
          toRole: Role.MANAGER,
          text: "HR Note: Please attach finalized compensation band.",
        },
      }),
    ]);
    await page.getByTestId("queue-status-filter").selectOption("CHANGES_REQUESTED");
    await page.getByTestId("mgr-refresh-btn").click();
    await page.getByTestId(`queue-item-${mailC.id}`).click();
    await expect(page.getByTestId("mgr-note-thread")).toContainText(
      "HR Note: Please attach finalized compensation band.",
    );

    // Delegation to second manager & clear
    await page.getByTestId("delegate-approvals-btn").click();
    await expect(page.getByTestId("outgoing-delegation-status")).toContainText("Meera Manager");
    await page.getByTestId("clear-delegation-btn").click();
    await expect(page.getByTestId("mgr-notice")).toContainText("delegation ended");

    // 3. Manager Compose & My Mails: own MANAGER-level sends directly; own HR-level goes to WAITING_HR
    await page.getByTestId("mgr-tab-compose").click();
    await page.getByTestId("mgr-compose-type").selectOption("quotation");
    await page.getByTestId("mgr-compose-subject").fill("Direct Manager Quotation");
    await page.getByTestId("mgr-compose-body").fill("Sending direct manager quote.");
    await page.getByTestId("mgr-manual-email").fill("client@direct.test");
    await page.getByTestId("mgr-add-email-btn").click();
    await page.getByTestId("mgr-compose-submit-btn").click();
    await expect(page).toHaveURL(/\/mails\/[^/]+$/);
    await expect(page.getByTestId("mail-page-send-state")).toContainText(
      /Approved|Mail sent successfully|Approved — sending now/i,
    );

    await page.goto("/manager");
    await page.waitForLoadState("networkidle");
    await page.getByTestId("mgr-tab-compose").click();
    await page.getByTestId("mgr-compose-type").selectOption("policy change");
    await expect(page.getByTestId("mgr-own-hr-notice")).toBeVisible();
    await page.getByTestId("mgr-compose-subject").fill("External Policy Update");
    await page.getByTestId("mgr-compose-body").fill("Must go to HR first.");
    await page.getByTestId("mgr-manual-email").fill("partner@ext.test");
    await page.getByTestId("mgr-add-email-btn").click();
    await page.getByTestId("mgr-compose-submit-btn").click();
    await expect(page).toHaveURL(/\/mails\/[^/]+$/);
    await expect(page.getByTestId("mail-page-send-state")).toContainText("Waiting for HR approval");

    await page.goto("/manager");
    await page.waitForLoadState("networkidle");
    await page.getByTestId("mgr-tab-compose").click();
    await expect(page.getByTestId("mgr-my-mails-list")).toContainText("WAITING_HR");

    // 4. Leave Request approval from INSIDE the mail
    await page.getByTestId("mgr-tab-leave").click();
    await expect(page.getByTestId("leave-hr-setting-badge")).toContainText("OFF");

    const latestLeave = await prisma.leaveRequest.findFirstOrThrow({
      where: { reason: "Personal travel" },
      orderBy: { createdAt: "desc" },
    });

    await page.getByTestId(`toggle-leave-mail-${latestLeave.id}`).click();
    await page
      .getByTestId(`in-mail-leave-note-${latestLeave.id}`)
      .fill("Approved inside mail — have a safe trip.");
    await page.getByTestId(`in-mail-approve-leave-${latestLeave.id}`).click();
    await expect(page.getByTestId(`leave-status-${latestLeave.id}`)).toHaveText("APPROVED");

    // Verify staff and HR both received decision notification emails
    const staffMailRes = await page.request.get(
      `/api/dev/mailbox?to=${encodeURIComponent(staffEmail)}`,
    );
    const staffMailbox = await staffMailRes.json();
    expect(
      (staffMailbox.messages as Array<{ subject: string }>).some((m) =>
        m.subject.includes("Leave request update: APPROVED"),
      ),
    ).toBe(true);

    const hrMailRes = await page.request.get(`/api/dev/mailbox?to=${encodeURIComponent(hrEmail)}`);
    const hrMailbox = await hrMailRes.json();
    expect(
      (hrMailbox.messages as Array<{ subject: string }>).some((m) =>
        m.subject.includes("Leave request APPROVED"),
      ),
    ).toBe(true);

    // 5. Team numbers only + no company-wide analytics
    await page.getByTestId("mgr-tab-numbers").click();
    await expect(page.getByTestId("team-numbers-table")).toContainText("Chithritha");
    await expect(page.getByTestId("shared-reports-panel")).toContainText(
      "No company-wide HR reports shared yet",
    );

    // 6. Manager automations (weekly report to HR & team reminder)
    await page.getByTestId("mgr-tab-automations").click();
    await page.getByTestId("mgr-auto-type").selectOption("WEEKLY_TEAM_REPORT_TO_HR");
    await page.getByTestId("mgr-auto-name").fill("Friday HR Summary");
    await page.getByTestId("mgr-auto-submit").click();
    await expect(page.getByTestId("mgr-automations-list")).toContainText("Friday HR Summary");

    await page.getByTestId("logout-button").click();

    // 7. Staff logs back in, sees Mail B CHANGES_REQUESTED + manager note, edits & resubmits, and sees Mail A QUEUED/SENT
    await loginWithEmailOtp(page, staffEmail, staffPw);
    await expect(page).toHaveURL(/\/staff$/);
    await page.getByTestId("tab-mails").click();
    await expect(page.getByTestId(`mail-status-${mailA.id}`)).toHaveText(/^(QUEUED|SENT)$/);
    await page.getByTestId(`open-mail-${mailB.id}`).click();
    await expect(page.getByTestId("mail-note-thread")).toContainText(
      "Remove spam wording and fill company name.",
    );
    await page.getByTestId("detail-edit-subject").fill("Clean Proposal for Prospect");
    await page.getByTestId("detail-edit-body").fill("Hello, clean proposal attached.");
    await page.getByTestId("detail-resubmit-btn").click();
    await expect(page.getByTestId("detail-mail-status")).toHaveText("WAITING_MANAGER");

    // 8. HR enables "Leave also needs HR approval" -> verify Manager approval goes to WAITING_HR
    await page.getByTestId("logout-button").click();
    await loginWithEmailOtp(page, hrEmail, hrPw);
    await page.getByTestId("hr-leave-setting-toggle").click();
    await expect(page.getByTestId("hr-leave-setting-toggle")).toContainText(
      "Turn OFF HR leave step",
    );
    await page.getByTestId("logout-button").click();

    await loginWithEmailOtp(page, staffEmail, staffPw);
    await page.getByTestId("tab-leave").click();
    await page.getByTestId("leave-start-date").fill("2027-01-05");
    await page.getByTestId("leave-end-date").fill("2027-01-06");
    await page.getByTestId("leave-reason").fill("Medical checkup");
    await page.getByTestId("leave-submit-btn").click();
    await page.getByTestId("logout-button").click();

    await loginWithEmailOtp(page, mgrEmail, mgrPw);
    await page.getByTestId("mgr-tab-leave").click();
    await expect(page.getByTestId("leave-hr-setting-badge")).toContainText("ON");
    const secondLeave = await prisma.leaveRequest.findFirstOrThrow({
      where: { reason: "Medical checkup" },
      orderBy: { createdAt: "desc" },
    });
    await page.getByTestId(`approve-leave-${secondLeave.id}`).click();
    await expect(page.getByTestId(`leave-status-${secondLeave.id}`)).toHaveText("WAITING_HR");
  });
});
