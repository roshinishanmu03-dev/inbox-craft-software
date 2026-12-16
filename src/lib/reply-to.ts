import crypto from "node:crypto";
import { getSessionSecret } from "@/lib/env";
import { prisma } from "@/lib/prisma";

export function getReplyToDomain(): string {
  const configured = process.env.REPLY_TO_DOMAIN?.trim();
  if (configured) return configured.toLowerCase();
  return "replies.inboxcraft.local";
}

function signMailIdForReply(mailId: string): string {
  return crypto
    .createHmac("sha256", getSessionSecret())
    .update(`reply:${mailId}`)
    .digest("hex")
    .slice(0, 12);
}

export function buildMailReplyToAddress(mailId: string): string {
  const sig = signMailIdForReply(mailId);
  return `reply+${mailId}.${sig}@${getReplyToDomain()}`;
}

export function extractEmailAddress(raw: string): string {
  const trimmed = raw.trim();
  const angleMatch = trimmed.match(/<([^<>@\s]+@[^<>@\s]+)>/);
  if (angleMatch?.[1]) {
    return angleMatch[1].trim().toLowerCase();
  }
  const emailMatch = trimmed.match(
    /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}|[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+)/,
  );
  return (emailMatch?.[1] ?? trimmed).trim().toLowerCase();
}

export function parseSenderIdentity(rawFrom: string): { email: string; name: string | null } {
  const trimmed = rawFrom.trim();
  const angleIdx = trimmed.indexOf("<");
  if (angleIdx > 0) {
    const rawName = trimmed
      .slice(0, angleIdx)
      .trim()
      .replace(/^["']|["']$/g, "");
    const email = extractEmailAddress(trimmed);
    return { email, name: rawName || null };
  }
  return { email: extractEmailAddress(trimmed), name: null };
}

export function parseMailIdFromReplyTo(rawTo: string): string | null {
  const email = extractEmailAddress(rawTo);
  const atIdx = email.indexOf("@");
  if (atIdx <= 0) return null;

  const localPart = email.slice(0, atIdx);
  if (!localPart.startsWith("reply+")) return null;

  const token = localPart.slice("reply+".length);
  if (!token) return null;

  const dotIdx = token.indexOf(".");
  if (dotIdx === -1) {
    return /^[a-z0-9_-]{8,64}$/i.test(token) ? token : null;
  }

  const mailId = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!mailId || !sig) return null;

  const expected = signMailIdForReply(mailId);
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  return mailId;
}

export async function ensureMailReplyToAddress(mail: {
  id: string;
  replyToAddress: string | null;
}): Promise<string> {
  if (mail.replyToAddress) {
    return mail.replyToAddress;
  }

  const replyToAddress = buildMailReplyToAddress(mail.id);
  await prisma.mail.update({
    where: { id: mail.id },
    data: { replyToAddress },
  });
  return replyToAddress;
}
