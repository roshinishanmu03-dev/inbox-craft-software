import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyResendWebhookSignature } from "@/lib/webhook";
import { recordAuditLog } from "@/lib/auth";
import { handleResendInboundPayload } from "@/app/api/webhooks/resend-inbound/route";

interface ResendWebhookPayload {
  type?: string;
  created_at?: string;
  data?: {
    email_id?: string;
    to?: string[];
    bounce?: { message?: string };
  };
}

export async function POST(req: Request) {
  const rawBody = await req.text();
  const svixId = req.headers.get("svix-id");
  const svixTimestamp = req.headers.get("svix-timestamp");
  const svixSignature = req.headers.get("svix-signature");

  const valid = verifyResendWebhookSignature({
    rawBody,
    svixId,
    svixTimestamp,
    svixSignature,
    secret: process.env.RESEND_WEBHOOK_SECRET,
  });

  if (!valid) {
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 401 });
  }

  let payload: ResendWebhookPayload;
  try {
    payload = JSON.parse(rawBody) as ResendWebhookPayload;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const eventType = payload.type || "";
  if (eventType === "email.received") {
    return handleResendInboundPayload(payload as Record<string, unknown>);
  }

  const messageId = payload.data?.email_id;
  if (!messageId) {
    return NextResponse.json({ ok: true, ignored: "No email_id in event" });
  }

  const recipients = await prisma.recipient.findMany({
    where: { resendMessageId: messageId },
  });

  if (recipients.length === 0) {
    return NextResponse.json({ ok: true, matched: 0 });
  }

  const now = new Date();

  for (const r of recipients) {
    switch (eventType) {
      case "email.delivered": {
        await prisma.recipient.update({
          where: { id: r.id },
          data: {
            deliveryStatus:
              r.deliveryStatus === "OPENED" || r.deliveryStatus === "CLICKED"
                ? r.deliveryStatus
                : "DELIVERED",
            deliveredAt: now,
          },
        });
        break;
      }

      case "email.bounced": {
        const bounceReason =
          payload.data?.bounce?.message?.trim() || "Email bounced at recipient mail server.";
        await prisma.$transaction([
          prisma.recipient.update({
            where: { id: r.id },
            data: {
              deliveryStatus: "BOUNCED",
              bouncedAt: now,
              notSentReason: bounceReason,
            },
          }),
          prisma.suppressionEntry.upsert({
            where: {
              companyId_email: { companyId: r.companyId, email: r.email.toLowerCase() },
            },
            update: { reason: "BOUNCED" },
            create: {
              companyId: r.companyId,
              email: r.email.toLowerCase(),
              reason: "BOUNCED",
            },
          }),
        ]);
        break;
      }

      case "email.complained": {
        await prisma.$transaction([
          prisma.recipient.update({
            where: { id: r.id },
            data: {
              deliveryStatus: "COMPLAINED",
              complainedAt: now,
              notSentReason: "Recipient reported spam (complained).",
            },
          }),
          prisma.suppressionEntry.upsert({
            where: {
              companyId_email: { companyId: r.companyId, email: r.email.toLowerCase() },
            },
            update: { reason: "COMPLAINED" },
            create: {
              companyId: r.companyId,
              email: r.email.toLowerCase(),
              reason: "COMPLAINED",
            },
          }),
        ]);
        break;
      }

      case "email.opened": {
        await prisma.recipient.update({
          where: { id: r.id },
          data: {
            deliveryStatus: r.deliveryStatus === "CLICKED" ? "CLICKED" : "OPENED",
            openedAt: now,
          },
        });
        break;
      }

      case "email.clicked": {
        await prisma.recipient.update({
          where: { id: r.id },
          data: {
            deliveryStatus: "CLICKED",
            clickedAt: now,
          },
        });
        break;
      }

      default:
        break;
    }

    await recordAuditLog({
      companyId: r.companyId,
      actorId: null,
      action: `RESEND_WEBHOOK_${eventType.replace(/[^a-zA-Z0-9]+/g, "_").toUpperCase()}`,
      targetType: "Recipient",
      targetId: r.id,
      metadata: { email: r.email, resendMessageId: messageId },
    });
  }

  return NextResponse.json({ ok: true, matched: recipients.length, eventType });
}
