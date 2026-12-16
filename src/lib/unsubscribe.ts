import crypto from "node:crypto";
import { getAppUrl, getSessionSecret } from "@/lib/env";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function createUnsubscribeToken(companyId: string, email: string): string {
  const payload = Buffer.from(
    JSON.stringify({ cid: companyId, em: email.trim().toLowerCase() }),
    "utf8",
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(`unsub:${payload}`)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyUnsubscribeToken(
  token: string | undefined,
): { companyId: string; email: string } | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;

  const expectedSig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(`unsub:${payload}`)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      cid?: unknown;
      em?: unknown;
    };
    if (typeof parsed.cid !== "string" || typeof parsed.em !== "string") {
      return null;
    }
    return {
      companyId: parsed.cid,
      email: parsed.em.toLowerCase(),
    };
  } catch {
    return null;
  }
}

export function appendExternalUnsubscribeFooter(input: {
  body: string;
  companyName: string;
  footerAddress?: string | null;
  companyId: string;
  email: string;
}): { text: string; html: string; unsubscribeUrl: string } {
  const token = createUnsubscribeToken(input.companyId, input.email);
  const unsubscribeUrl = `${getAppUrl()}/unsubscribe?token=${encodeURIComponent(token)}`;
  const footerLine = input.footerAddress?.trim()
    ? `${input.companyName} · ${input.footerAddress.trim()}`
    : input.companyName;

  const text = `${input.body}\n\n---\nSent by ${footerLine} via Inbox Craft.\nUnsubscribe from future external emails: ${unsubscribeUrl}`;

  const htmlBody = escapeHtml(input.body).replace(/\n/g, "<br />");
  const html = `<div style="font-family:system-ui,-apple-system,sans-serif;line-height:1.5;color:#111827;">
  <div>${htmlBody}</div>
  <hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0;" />
  <p style="font-size:12px;color:#6b7280;margin:0;">
    Sent by ${escapeHtml(footerLine)} via Inbox Craft.<br />
    <a href="${escapeHtml(unsubscribeUrl)}" style="color:#4338ca;">Unsubscribe from future external emails</a>
  </p>
</div>`;

  return { text, html, unsubscribeUrl };
}
