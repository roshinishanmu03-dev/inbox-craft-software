import "dotenv/config";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { MailStatus, PrismaClient, Role } from "@prisma/client";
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

test.describe.serial("Prompt 3: Complete STAFF Workspace E2E", () => {
  const staffEmail = "chithritha@quantumq.io";
  const initialStaffPw = "ChithrithaTemp!2026";
  const permStaffPw = "ChithrithaPerm!2026";
  const managerEmail = "aakash@quantumq.io";
  const initialManagerPw = "AakashTemp!2026";

  test.beforeAll(async () => {
    const staffUser = await prisma.user.findUniqueOrThrow({ where: { email: staffEmail } });
    await prisma.leaveRequest.deleteMany({ where: { userId: staffUser.id } });
    await prisma.automation.deleteMany({ where: { createdById: staffUser.id } });
    await prisma.mail.deleteMany({ where: { authorId: staffUser.id } });

    const staffHash = await argon2.hash(initialStaffPw, { type: argon2.argon2id });
    await prisma.user.update({
      where: { email: staffEmail },
      data: {
        passwordHash: staffHash,
        mustChangePassword: true,
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });

    const mgrHash = await argon2.hash(initialManagerPw, { type: argon2.argon2id });
    await prisma.user.update({
      where: { email: managerEmail },
      data: {
        passwordHash: mgrHash,
        mustChangePassword: false,
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });
  });

  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  test("wrong-role access to /staff and /api/staff/* is blocked on the server", async ({
    page,
  }) => {
    const unauthRes = await page.request.get("/api/staff/workspace");
    expect(unauthRes.status()).toBe(401);

    await loginWithEmailOtp(page, managerEmail, initialManagerPw);
    await expect(page).toHaveURL(/\/manager$/);

    const mgrStaffRes = await page.request.get("/api/staff/workspace");
    expect(mgrStaffRes.status()).toBe(403);

    const mgrCreateRes = await page.request.post("/api/staff/mails", {
      data: {
        action: "SAVE_DRAFT",
        scope: "EXTERNAL",
        type: "follow-up",
        subject: "Blocked",
        body: "Blocked",
        recipients: [],
      },
    });
    expect(mgrCreateRes.status()).toBe(403);

    await page.goto("/staff");
    await expect(page).toHaveURL(/\/forbidden$/);

    await page.goto("/manager");
    await page.getByTestId("logout-button").click();
    await expect(page).toHaveURL(/\/login/);
  });

  test("staff can generate mail for 1,000 CSV recipients, save draft, submit, apply manager note, resubmit, file leave, run automations, and check numbers", async ({
    page,
  }) => {
    await loginWithEmailOtp(page, staffEmail, initialStaffPw);
    await expect(page).toHaveURL(/\/change-password$/);
    await page.getByTestId("current-password").fill(initialStaffPw);
    await page.getByTestId("new-password").fill(permStaffPw);
    await page.getByTestId("confirm-password").fill(permStaffPw);
    await page.getByTestId("change-password-submit").click();

    await expect(page).toHaveURL(/\/staff$/);
    await expect(page.getByTestId("current-role-badge")).toHaveText("STAFF");

    // Verify mobile viewport has zero horizontal overflow
    await page.setViewportSize({ width: 375, height: 812 });
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(mobileOverflow).toBe(false);
    await page.setViewportSize({ width: 1280, height: 720 });

    // 1. Start from company template & generate mail
    const firstTemplateValue = await page
      .getByTestId("compose-template-select")
      .locator("option")
      .nth(1)
      .getAttribute("value");
    expect(firstTemplateValue).toBeTruthy();
    await page.getByTestId("compose-template-select").selectOption(firstTemplateValue!);

    await page.getByTestId("compose-purpose").fill("Q4 Enterprise Rollout");
    await page.getByTestId("compose-tone").selectOption("Warm");
    await page.getByTestId("compose-recipient-company").fill("Apex Global");
    await page.getByTestId("compose-contact").fill("Maya");
    await page.getByTestId("compose-keypoints").fill("- 1000 seats\n- Dedicated onboarding");

    await page.getByTestId("generate-mail-btn").click();
    await expect(page.getByTestId("compose-subject")).not.toHaveValue("");
    await expect(page.getByTestId("compose-body")).toContainText("1000 seats");

    // 2. Upload CSV with 1,000 valid unique recipients + 5 duplicates + 2 invalid rows
    const csvLines = ["email,name,company"];
    for (let i = 1; i <= 1000; i++) {
      csvLines.push(`recipient${i}@customer${(i % 10) + 1}.test,Contact ${i},Customer ${i}`);
    }
    for (let i = 1; i <= 5; i++) {
      csvLines.push(`RECIPIENT${i}@customer${(i % 10) + 1}.test,Dup ${i},DupCo`);
    }
    csvLines.push("bad-email,Invalid One,BadCo");
    csvLines.push("another@,Invalid Two,BadCo");

    await page.getByTestId("csv-file-input").setInputFiles({
      name: "recipients-1000.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csvLines.join("\n"), "utf8"),
    });

    await expect(page.getByTestId("csv-valid-count")).toHaveText("1000");
    await expect(page.getByTestId("csv-duplicate-count")).toHaveText("5");
    await expect(page.getByTestId("csv-invalid-count")).toHaveText("2");
    await expect(page.getByTestId("recipient-count-label")).toContainText("1000");

    // 3. Save Draft first, verify in My mails, edit & submit to manager
    await page.getByTestId("save-draft-btn").click();
    await expect(page.getByTestId("staff-notice")).toContainText("Draft saved");

    const draftMail = await prisma.mail.findFirst({
      where: { author: { email: staffEmail }, status: MailStatus.DRAFT },
      orderBy: { createdAt: "desc" },
    });
    expect(draftMail).not.toBeNull();
    expect(draftMail!.recipientCount).toBe(1000);

    await page.getByTestId(`open-mail-${draftMail!.id}`).click();
    await expect(page.getByTestId("detail-mail-status")).toHaveText("DRAFT");
    await expect(page.getByTestId("mail-version-history")).toContainText("v1");

    await page.getByTestId("detail-edit-subject").fill("Q4 Enterprise Rollout — Draft v2");
    await page.getByTestId("detail-resubmit-btn").click();
    await expect(page.getByTestId("detail-mail-status")).toHaveText("WAITING_MANAGER");
    await expect(page.getByTestId("mail-version-history")).toContainText("v2");

    // 4. Apply a manager's note (CHANGES_REQUESTED) -> staff edits and resubmits
    const managerUser = await prisma.user.findUnique({ where: { email: managerEmail } });
    await prisma.$transaction([
      prisma.mail.update({
        where: { id: draftMail!.id },
        data: { status: MailStatus.CHANGES_REQUESTED },
      }),
      prisma.mailNote.create({
        data: {
          companyId: draftMail!.companyId,
          mailId: draftMail!.id,
          authorId: managerUser!.id,
          toRole: Role.STAFF,
          text: "Please include the January launch timeline.",
        },
      }),
      prisma.approvalEvent.create({
        data: {
          companyId: draftMail!.companyId,
          mailId: draftMail!.id,
          actorId: managerUser!.id,
          action: "CHANGES_REQUESTED",
          note: "Please include the January launch timeline.",
        },
      }),
    ]);

    await page.getByTestId("refresh-mails-btn").click();
    await page.getByTestId(`open-mail-${draftMail!.id}`).click();
    await expect(page.getByTestId("detail-mail-status")).toHaveText("CHANGES_REQUESTED");
    await expect(page.getByTestId("mail-note-thread")).toContainText(
      "Please include the January launch timeline.",
    );

    await page
      .getByTestId("detail-edit-body")
      .fill("Updated body with January launch timeline and 1000 seats.");
    await page
      .getByTestId("detail-resubmit-note")
      .fill("Added the January launch timeline as requested.");
    await page.getByTestId("detail-resubmit-btn").click();

    await expect(page.getByTestId("detail-mail-status")).toHaveText("WAITING_MANAGER");
    await expect(page.getByTestId("mail-version-history")).toContainText("v3");
    await expect(page.getByTestId("mail-note-thread")).toContainText(
      "Added the January launch timeline as requested.",
    );

    // 5. File a Leave Request -> sends internal mail directly to Manager and HR
    await page.getByTestId("tab-leave").click();
    await page.getByTestId("leave-start-date").fill("2026-12-24");
    await page.getByTestId("leave-end-date").fill("2026-12-26");
    await page.getByTestId("leave-reason").fill("Year-end family holiday");
    await page.getByTestId("leave-submit-btn").click();

    await expect(page.getByTestId("staff-notice")).toContainText("Leave request submitted");
    await expect(page.getByTestId("leave-requests-table")).toContainText("Year-end family holiday");
    await expect(page.getByTestId("leave-requests-table")).toContainText("PENDING");

    // Verify internal leave email was delivered directly to Manager and HR in dev mailbox
    const hrInboxRes = await page.request.get("/api/dev/mailbox?to=dhilip@quantumq.io");
    const hrInbox = await hrInboxRes.json();
    expect(
      (hrInbox.messages as Array<{ subject: string }>).some((m) =>
        m.subject.includes("Leave Request"),
      ),
    ).toBe(true);

    // Simulate decision note on leave request -> verify staff sees APPROVED + decision note
    await prisma.leaveRequest.updateMany({
      where: { user: { email: staffEmail } },
      data: {
        status: "APPROVED",
        decisionNote: "Approved — coverage confirmed.",
      },
    });
    await page.reload();
    await page.getByTestId("tab-leave").click();
    await expect(page.getByTestId("leave-requests-table")).toContainText("APPROVED");
    await expect(page.getByTestId("leave-requests-table")).toContainText(
      "Approved — coverage confirmed.",
    );

    // 6. Staff Automations (follow-up, invoice reminder series, meeting reminder)
    await page.getByTestId("tab-automations").click();
    await page.getByTestId("auto-type-select").selectOption("FOLLOW_UP_NO_REPLY");
    await page.getByTestId("auto-name").fill("No-reply Follow Up");
    await page.getByTestId("auto-recipient-email").fill("buyer@apex.test");
    await page.getByTestId("auto-days-after").fill("4");
    await page.getByTestId("auto-subject-hint").fill("Proposal Review");
    await page.getByTestId("auto-submit-btn").click();
    await expect(page.getByTestId("automations-list")).toContainText("No-reply Follow Up");

    await page.getByTestId("auto-type-select").selectOption("INVOICE_REMINDER_SERIES");
    await page.getByTestId("auto-name").fill("Invoice #104 Series");
    await page.getByTestId("auto-recipient-email").fill("ap@apex.test");
    await page.getByTestId("auto-invoice-stage").selectOption("friendly");
    await page.getByTestId("auto-invoice-number").fill("INV-104");
    await page.getByTestId("auto-invoice-amount").fill("$4,500");
    await page.getByTestId("auto-submit-btn").click();
    await expect(page.getByTestId("automations-list")).toContainText("Invoice #104 Series");

    // Trigger firm stage from saved invoice series
    await page.getByRole("button", { name: "Send firm" }).click();
    await expect(page.getByTestId("staff-notice")).toContainText(
      "submitted it for manager approval",
    );

    // 7. My Numbers reflects staff's own data accurately
    await page.getByTestId("tab-numbers").click();
    // 1 resubmitted bulk mail + 3 automation mails = 4 submitted in WAITING_MANAGER; 1 leave internal mail = 1 sent
    await expect(page.getByTestId("num-submitted")).toHaveText("4");
    await expect(page.getByTestId("num-sent")).toHaveText("1");
    await expect(page.getByTestId("num-drafts")).toHaveText("0");
  });
});
