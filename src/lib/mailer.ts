import { Resend } from "resend";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isDevMailboxEnabled } from "@/lib/env";

interface SendEmailInput {
  to: string;
  subject: string;
  text: string;
  html?: string;
  metadata?: Record<string, unknown>;
}

export async function sendSystemEmail(input: SendEmailInput): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM_EMAIL?.trim() || "Inbox Craft <no-reply@inboxcraft.local>";

  if (isDevMailboxEnabled()) {
    await prisma.devEmailMessage.create({
      data: {
        to: input.to.toLowerCase(),
        subject: input.subject,
        text: input.text,
        html: input.html ?? null,
        metadata: (input.metadata ?? {}) as Prisma.InputJsonValue,
      },
    });
  }

  if (apiKey) {
    const resend = new Resend(apiKey);
    const result = await resend.emails.send({
      from,
      to: input.to,
      subject: input.subject,
      text: input.text,
      html: input.html,
    });
    if (result.error) {
      throw new Error(`Resend error: ${result.error.message}`);
    }
    return;
  }

  if (process.env.NODE_ENV !== "production") {
    console.info(`[mailer:dev] To=${input.to} | Subject="${input.subject}"\n${input.text}`);
  }
}

export async function sendLoginOtpEmail(to: string, name: string, code: string) {
  await sendSystemEmail({
    to,
    subject: "Your Inbox Craft verification code",
    text: `Hello ${name},\n\nYour one-time sign-in code is: ${code}\n\nThis code expires in 10 minutes. If you did not request this code, please secure your account immediately.`,
    metadata: { kind: "LOGIN_OTP", code },
  });
}

export async function sendPasswordResetEmail(to: string, name: string, resetUrl: string) {
  await sendSystemEmail({
    to,
    subject: "Reset your Inbox Craft password",
    text: `Hello ${name},\n\nUse this single-use link to reset your password (expires in 30 minutes):\n${resetUrl}\n\nIf you did not request a password reset, you can ignore this email.`,
    metadata: { kind: "PASSWORD_RESET", resetUrl },
  });
}

export async function sendNewDeviceAlertEmail(
  to: string,
  name: string,
  details: { userAgent: string; ipAddress: string; timestamp: string },
) {
  await sendSystemEmail({
    to,
    subject: "Security alert: New device sign-in on Inbox Craft",
    text: `Hello ${name},\n\nA sign-in to your Inbox Craft account occurred from a new device:\n- Time: ${details.timestamp}\n- Device/Browser: ${details.userAgent}\n- IP Address: ${details.ipAddress}\n\nIf this wasn't you, reset your password immediately and contact your administrator.`,
    metadata: { kind: "NEW_DEVICE_ALERT", ...details },
  });
}

export async function sendChangeRequestUpdateEmail(
  to: string,
  requesterName: string,
  details: {
    requestId: string;
    title: string;
    status: string;
    rootNote?: string | null;
    rootQuestion?: string | null;
  },
) {
  const lines = [
    `Hello ${requesterName},`,
    "",
    `Your platform change request "${details.title}" has been updated by Roshini Shanmugam (Platform Root Admin).`,
    `New status: ${details.status}`,
  ];
  if (details.rootNote) {
    lines.push(`Root admin note: ${details.rootNote}`);
  }
  if (details.rootQuestion) {
    lines.push(`Question for you: ${details.rootQuestion}`);
  }
  lines.push("", "Sign in to Inbox Craft and open Change Requests to view details or reply.");

  await sendSystemEmail({
    to,
    subject: `Change Request Update (${details.status}): ${details.title}`,
    text: lines.join("\n"),
    metadata: { kind: "CHANGE_REQUEST_UPDATE", ...details },
  });
}
