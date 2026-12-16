import "dotenv/config";
import crypto from "node:crypto";
import argon2 from "argon2";
import { PrismaClient, Role, UserStatus } from "@prisma/client";
import { createDefaultMailTypeRules } from "../src/lib/mail-rules";

const prisma = new PrismaClient();

function generateOneTimePassword(length = 16): string {
  // URL-safe high-entropy password with mixed classes
  const raw = crypto.randomBytes(length).toString("base64url").slice(0, length);
  return `Ic!${raw}9`;
}

function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const partA = crypto.randomBytes(2).toString("hex").toUpperCase();
    const partB = crypto.randomBytes(2).toString("hex").toUpperCase();
    codes.push(`${partA}-${partB}`);
  }
  return codes;
}

async function main() {
  const rootEmail = process.env.ROOT_ADMIN_EMAIL?.trim().toLowerCase();
  const rootPassword = process.env.ROOT_ADMIN_PASSWORD?.trim();
  const rootName = process.env.ROOT_ADMIN_NAME?.trim() || "Roshini Shanmugam";
  const rootTotpSecret = process.env.ROOT_ADMIN_TOTP_SECRET?.trim() || null;

  if (!rootEmail || !rootPassword) {
    throw new Error(
      "ROOT_ADMIN_EMAIL and ROOT_ADMIN_PASSWORD must be set in environment variables before running seed.",
    );
  }

  console.log("[seed] Seeding Inbox Craft database...");

  // 1. Seed Platform Root Admin (Roshini Shanmugam)
  let rootUser = await prisma.user.findUnique({ where: { email: rootEmail } });
  if (!rootUser) {
    const passwordHash = await argon2.hash(rootPassword, { type: argon2.argon2id });
    rootUser = await prisma.user.create({
      data: {
        email: rootEmail,
        name: rootName,
        passwordHash,
        role: Role.ROOT_ADMIN,
        companyId: null,
        status: UserStatus.ACTIVE,
        mustChangePassword: false,
        totpSecret: rootTotpSecret,
        totpEnabled: Boolean(rootTotpSecret),
      },
    });

    if (rootTotpSecret) {
      const recoveryCodes = generateRecoveryCodes(8);
      await prisma.recoveryCode.createMany({
        data: await Promise.all(
          recoveryCodes.map(async (code) => ({
            userId: rootUser!.id,
            codeHash: await argon2.hash(code, { type: argon2.argon2id }),
          })),
        ),
      });
      console.log(`[seed] Root Admin recovery codes (shown once): ${recoveryCodes.join(", ")}`);
    }

    await prisma.auditLog.create({
      data: {
        companyId: null,
        actorId: rootUser.id,
        action: "ROOT_ADMIN_SEEDED",
        targetType: "User",
        targetId: rootUser.id,
        metadata: { email: rootEmail },
      },
    });
    console.log(`[seed] Created ROOT_ADMIN: ${rootName} <${rootEmail}>`);
  } else {
    console.log(`[seed] ROOT_ADMIN already exists: ${rootEmail}`);
  }

  // 2. Seed Demo Company: QuantumQ
  let quantumq = await prisma.company.findUnique({ where: { slug: "quantumq" } });
  if (!quantumq) {
    quantumq = await prisma.$transaction(async (tx) => {
      const company = await tx.company.create({
        data: {
          name: "QuantumQ",
          slug: "quantumq",
          domain: "quantumq.io",
          isActive: true,
          lastActivityAt: new Date(),
        },
      });

      await tx.companySettings.create({
        data: {
          companyId: company.id,
          timezone: "Asia/Kolkata",
          defaultSenderName: "QuantumQ Team",
          defaultReplyTo: "hello@quantumq.io",
          dailyReportHour: 18,
        },
      });

      await createDefaultMailTypeRules(tx, company.id);

      await tx.auditLog.create({
        data: {
          companyId: company.id,
          actorId: rootUser!.id,
          action: "COMPANY_SEEDED",
          targetType: "Company",
          targetId: company.id,
          metadata: { name: "QuantumQ", slug: "quantumq" },
        },
      });

      return company;
    });
    console.log(`[seed] Created Company: QuantumQ (${quantumq.id})`);
  } else {
    // Ensure default rules and settings exist idempotently
    await prisma.$transaction(async (tx) => {
      await tx.companySettings.upsert({
        where: { companyId: quantumq!.id },
        update: {},
        create: {
          companyId: quantumq!.id,
          timezone: "Asia/Kolkata",
          defaultSenderName: "QuantumQ Team",
          defaultReplyTo: "hello@quantumq.io",
          dailyReportHour: 18,
        },
      });
      await createDefaultMailTypeRules(tx, quantumq!.id);
    });
    console.log(`[seed] Company QuantumQ already exists (${quantumq.id})`);
  }

  // 3. Seed QuantumQ Demo Users with random one-time passwords printed once
  const demoUsers: Array<{ name: string; email: string; role: Role }> = [
    { name: "Dhilip Kumar", email: "dhilip@quantumq.io", role: Role.HR },
    { name: "Aakash", email: "aakash@quantumq.io", role: Role.MANAGER },
    { name: "Chithritha", email: "chithritha@quantumq.io", role: Role.STAFF },
  ];

  const createdCredentials: Array<{
    name: string;
    email: string;
    role: Role;
    oneTimePassword: string;
  }> = [];

  for (const spec of demoUsers) {
    const existing = await prisma.user.findUnique({ where: { email: spec.email } });
    if (!existing) {
      const otpPassword = generateOneTimePassword(14);
      const passwordHash = await argon2.hash(otpPassword, { type: argon2.argon2id });
      const created = await prisma.user.create({
        data: {
          email: spec.email,
          name: spec.name,
          passwordHash,
          role: spec.role,
          companyId: quantumq.id,
          status: UserStatus.ACTIVE,
          mustChangePassword: true,
        },
      });
      await prisma.auditLog.create({
        data: {
          companyId: quantumq.id,
          actorId: rootUser.id,
          action: "USER_SEEDED",
          targetType: "User",
          targetId: created.id,
          metadata: { role: spec.role, email: spec.email },
        },
      });
      createdCredentials.push({ ...spec, oneTimePassword: otpPassword });
    }
  }

  if (createdCredentials.length > 0) {
    console.log("\n=============================================================");
    console.log("QuantumQ One-Time Demo Passwords (printed ONCE — save now):");
    for (const cred of createdCredentials) {
      console.log(`  [${cred.role}] ${cred.name} <${cred.email}> -> ${cred.oneTimePassword}`);
    }
    console.log("=============================================================\n");
  } else {
    console.log("[seed] QuantumQ demo users already exist (passwords unchanged).");
  }

  // 4. Seed starter company templates for QuantumQ if none exist
  const hrUser = await prisma.user.findUnique({ where: { email: "dhilip@quantumq.io" } });
  const existingTemplateCount = await prisma.template.count({ where: { companyId: quantumq.id } });
  if (hrUser && existingTemplateCount === 0) {
    await prisma.template.createMany({
      data: [
        {
          companyId: quantumq.id,
          createdById: hrUser.id,
          name: "Client Follow-Up",
          type: "follow-up",
          scope: "EXTERNAL",
          subject: "Following up on our recent conversation — {{company}}",
          body: "Hi {{contact}},\n\nI wanted to follow up on our recent discussion regarding {{purpose}}.\n\nKey highlights:\n{{keyPoints}}\n\nPlease let us know a convenient time to connect this week.\n\nBest regards,\n{{sender}}",
        },
        {
          companyId: quantumq.id,
          createdById: hrUser.id,
          name: "Invoice Reminder (Friendly)",
          type: "invoice reminder",
          scope: "EXTERNAL",
          subject: "Friendly reminder: upcoming invoice for {{company}}",
          body: "Hi {{contact}},\n\nHope you are doing well. This is a friendly reminder regarding the open invoice for {{company}}.\n\nDetails:\n{{keyPoints}}\n\nPlease let us know if you need another copy of the invoice or any billing details.\n\nThank you,\n{{sender}}",
        },
        {
          companyId: quantumq.id,
          createdById: hrUser.id,
          name: "Meeting Request",
          type: "meeting request",
          scope: "EXTERNAL",
          subject: "Meeting request: {{purpose}} — {{company}}",
          body: "Hi {{contact}},\n\nI would like to schedule a short meeting with you and the {{company}} team to cover {{purpose}}.\n\nAgenda:\n{{keyPoints}}\n\nLet me know what slots work best on your calendar.\n\nBest regards,\n{{sender}}",
        },
        {
          companyId: quantumq.id,
          createdById: hrUser.id,
          name: "Technical Proposal",
          type: "quotation",
          scope: "EXTERNAL",
          subject: "Technical proposal — {{purpose}}",
          body: "Hi {{contact}},\n\nThank you for discussing {{purpose}} with our team. Our proposed approach is based on the following requirements:\n\n{{keyPoints}}\n\nThe next step is a technical review meeting to confirm scope, owners, dependencies, and timeline.\n\nBest regards,\n{{sender}}",
        },
        {
          companyId: quantumq.id,
          createdById: hrUser.id,
          name: "Incident Status Update",
          type: "support reply",
          scope: "EXTERNAL",
          subject: "Incident status update — {{purpose}}",
          body: "Hello {{contact}},\n\nCurrent status: {{keyPoints}}\n\nBusiness impact: Please refer to the confirmed impact listed above. Next update: We will share the next verified status update as soon as available.\n\nRegards,\n{{sender}}",
        },
        {
          companyId: quantumq.id,
          createdById: hrUser.id,
          name: "Cloud Migration Plan",
          type: "team report",
          scope: "EXTERNAL",
          subject: "Cloud migration plan — {{company}}",
          body: "Hi {{contact}},\n\nThis message outlines the proposed migration plan for {{company}}:\n\n{{keyPoints}}\n\nPlease confirm the technical owners and readiness criteria for the next planning session.\n\nBest regards,\n{{sender}}",
        },
        {
          companyId: quantumq.id,
          createdById: hrUser.id,
          name: "Security & Compliance Review",
          type: "legal or compliance",
          scope: "EXTERNAL",
          subject: "Security and compliance review — {{company}}",
          body: "Hello {{contact}},\n\nWe would like to coordinate a security and compliance review for {{purpose}}. The requested review areas are:\n\n{{keyPoints}}\n\nPlease nominate the relevant security, legal, and technical contacts for the next session.\n\nRegards,\n{{sender}}",
        },
        {
          companyId: quantumq.id,
          createdById: hrUser.id,
          name: "SaaS Renewal & Expansion",
          type: "quotation",
          scope: "EXTERNAL",
          subject: "SaaS renewal and expansion review — {{company}}",
          body: "Hi {{contact}},\n\nWe are reviewing the next phase of our partnership with {{company}}. Key discussion points:\n\n{{keyPoints}}\n\nPlease confirm a suitable time to review renewal options and technical priorities.\n\nBest regards,\n{{sender}}",
        },
        {
          companyId: quantumq.id,
          createdById: hrUser.id,
          name: "Scheduled System Maintenance",
          type: "formal notice",
          scope: "EXTERNAL",
          subject: "Scheduled system maintenance notice",
          body: "Hello {{contact}},\n\nPlease note the following scheduled system maintenance activity:\n\n{{keyPoints}}\n\nNo additional action is required unless a prerequisite or expected impact is noted above.\n\nRegards,\n{{sender}}",
        },
      ],
    });
    console.log("[seed] Seeded IT starter templates for QuantumQ.");
  }

  console.log("[seed] Done.");
}

main()
  .catch((err) => {
    console.error("[seed] Error:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
