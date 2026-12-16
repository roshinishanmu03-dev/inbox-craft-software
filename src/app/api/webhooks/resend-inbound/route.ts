import { NextResponse } from "next/server";
import { verifyResendWebhookSignature } from "@/lib/webhook";
import { processInboundReply } from "@/lib/reply-tracker";

interface InboundEmailData {
  email_id?: string;
  from?: string;
  to?: string[] | string;
  subject?: string;
  text?: string;
  html?: string;
  created_at?: string;
}

interface InboundWebhookBody {
  type?: string;
  created_at?: string;
  data?: InboundEmailData;
  // Direct inbound normalization fallback
  email_id?: string;
  from?: string;
  to?: string[] | string;
  subject?: string;
  text?: string;
  html?: string;
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchResendReceivedEmailContent(emailId: string): Promise<{
  text?: string;
  html?: string;
  subject?: string;
  from?: string;
  to?: string[];
} | null> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return null;

  try {
    const res = await fetch(
      `https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`,
      {
        headers: { Authorization: `Bearer ${apiKey}` },
      },
    );
    if (!res.ok) return null;
    return (await res.json()) as {
      text?: string;
      html?: string;
      subject?: string;
      from?: string;
      to?: string[];
    };
  } catch {
    return null;
  }
}

export async function handleResendInboundPayload(payload: InboundWebhookBody) {
  const data: InboundEmailData = payload.data ?? payload;
  const emailId = data.email_id;
  let from = data.from || "";
  const rawTo = data.to;
  let toAddresses = Array.isArray(rawTo) ? rawTo : rawTo ? [rawTo] : [];
  let subject = data.subject || "";
  let text = data.text || "";
  let html = data.html || "";

  if (!text && !html && emailId) {
    const full = await fetchResendReceivedEmailContent(emailId);
    if (full) {
      text = full.text || "";
      html = full.html || "";
      subject = subject || full.subject || "";
      from = from || full.from || "";
      if (toAddresses.length === 0 && Array.isArray(full.to)) {
        toAddresses = full.to;
      }
    }
  }

  const body = (text || stripHtmlToText(html)).trim();
  if (!from || toAddresses.length === 0) {
    return NextResponse.json(
      { error: "Inbound email payload missing from or to address." },
      { status: 400 },
    );
  }

  const receivedAtRaw = data.created_at || payload.created_at;
  const receivedAt = receivedAtRaw ? new Date(receivedAtRaw) : new Date();

  const result = await processInboundReply({
    toAddresses,
    from,
    subject: subject || "(No subject)",
    body: body || "(Empty reply body)",
    externalMessageId: emailId || null,
    receivedAt: Number.isNaN(receivedAt.getTime()) ? new Date() : receivedAt,
  });

  if (!result.matched) {
    return NextResponse.json({ ok: true, matched: false, reason: result.reason });
  }

  return NextResponse.json({
    ok: true,
    matched: true,
    duplicate: result.duplicate,
    reply: {
      id: result.reply.id,
      mailId: result.reply.mailId,
      recipientId: result.reply.recipientId,
      senderEmail: result.reply.senderEmail,
      classification: result.reply.classification,
      classificationReason: result.reply.classificationReason,
      classificationSource: result.reply.classificationSource,
      isAngry: result.reply.isAngry,
    },
    stoppedAutomations: result.stoppedAutomations,
    alertCreated: result.alertCreated,
  });
}

export async function POST(req: Request) {
  const rawBody = await req.text();
  const svixId = req.headers.get("svix-id");
  const svixTimestamp = req.headers.get("svix-timestamp");
  const svixSignature = req.headers.get("svix-signature");

  const secret =
    process.env.RESEND_INBOUND_WEBHOOK_SECRET?.trim() || process.env.RESEND_WEBHOOK_SECRET?.trim();

  const valid = verifyResendWebhookSignature({
    rawBody,
    svixId,
    svixTimestamp,
    svixSignature,
    secret,
  });

  if (!valid) {
    return NextResponse.json({ error: "Invalid inbound webhook signature." }, { status: 401 });
  }

  let payload: InboundWebhookBody;
  try {
    payload = JSON.parse(rawBody) as InboundWebhookBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  if (payload.type && payload.type !== "email.received") {
    return NextResponse.json({ ok: true, ignored: `Unsupported event type ${payload.type}` });
  }

  return handleResendInboundPayload(payload);
}
