import crypto from "node:crypto";
import { getSessionSecret } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { forTenant } from "@/lib/tenant";

function getEncryptionKey(): Buffer {
  return crypto.createHash("sha256").update(`whk:${getSessionSecret()}`).digest();
}

export function encryptWebhookSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}.${tag.toString("hex")}.${encrypted.toString("hex")}`;
}

export function decryptWebhookSecret(stored: string): string {
  const parts = stored.split(".");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted webhook secret format.");
  }
  const [ivHex, tagHex, dataHex] = parts;
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    getEncryptionKey(),
    Buffer.from(ivHex!, "hex"),
  );
  decipher.setAuthTag(Buffer.from(tagHex!, "hex"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex!, "hex")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function signAutomationWebhookPayload(input: {
  rawBody: string;
  signingSecret: string;
  timestamp?: string;
}): { timestamp: string; signature: string } {
  const ts = input.timestamp ?? String(Math.floor(Date.now() / 1000));
  const hmac = crypto
    .createHmac("sha256", input.signingSecret)
    .update(`${ts}.${input.rawBody}`)
    .digest("hex");
  return { timestamp: ts, signature: `t=${ts},v1=${hmac}` };
}

export async function createCompanyWebhookKey(input: {
  companyId: string;
  actorId: string;
  name: string;
}) {
  const keyPrefix = `ic_whk_${crypto.randomBytes(6).toString("hex")}`;
  const signingSecret = `whsec_${crypto.randomBytes(24).toString("hex")}`;
  const encryptedSecret = encryptWebhookSecret(signingSecret);

  const tenantDb = forTenant(input.companyId);
  const key = await tenantDb.companyWebhookKey.create({
    data: {
      companyId: input.companyId,
      name: input.name,
      keyPrefix,
      encryptedSecret,
      isActive: true,
      createdById: input.actorId,
    },
    select: {
      id: true,
      name: true,
      keyPrefix: true,
      isActive: true,
      createdAt: true,
    },
  });

  return { key, signingSecret };
}

export async function verifyCompanyWebhookRequest(input: {
  apiKey: string | null;
  signatureHeader: string | null;
  timestampHeader: string | null;
  rawBody: string;
}) {
  const apiKey = input.apiKey?.trim();
  const sigHeader = input.signatureHeader?.trim();
  if (!apiKey || !sigHeader) {
    return { ok: false as const, error: "Missing x-api-key or x-webhook-signature header." };
  }

  const keyRow = await prisma.companyWebhookKey.findUnique({
    where: { keyPrefix: apiKey },
    select: {
      id: true,
      companyId: true,
      name: true,
      keyPrefix: true,
      encryptedSecret: true,
      isActive: true,
    },
  });

  if (!keyRow || !keyRow.isActive) {
    return { ok: false as const, error: "Invalid or revoked company API key." };
  }

  let signingSecret: string;
  try {
    signingSecret = decryptWebhookSecret(keyRow.encryptedSecret);
  } catch {
    return { ok: false as const, error: "Unable to verify signing key." };
  }

  // Support either `t=<ts>,v1=<hex>` or `sha256=<hex>` (+ optional x-webhook-timestamp)
  let ts = input.timestampHeader?.trim() || "";
  let candidateHex = "";

  if (sigHeader.includes("v1=")) {
    const parts = sigHeader.split(",").map((p) => p.trim());
    for (const part of parts) {
      if (part.startsWith("t=")) ts = part.slice(2);
      if (part.startsWith("v1=")) candidateHex = part.slice(3);
    }
  } else if (sigHeader.startsWith("sha256=")) {
    candidateHex = sigHeader.slice("sha256=".length);
  } else {
    candidateHex = sigHeader;
  }

  if (!candidateHex) {
    return { ok: false as const, error: "Malformed webhook signature." };
  }

  if (ts) {
    const tsNum = Number(ts);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > 300) {
      return { ok: false as const, error: "Webhook timestamp outside 5-minute tolerance." };
    }
  }

  const signedPayload = ts ? `${ts}.${input.rawBody}` : input.rawBody;
  const expectedHex = crypto
    .createHmac("sha256", signingSecret)
    .update(signedPayload)
    .digest("hex");

  const a = Buffer.from(candidateHex, "utf8");
  const b = Buffer.from(expectedHex, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false as const, error: "Invalid webhook signature." };
  }

  await prisma.companyWebhookKey.update({
    where: { id: keyRow.id },
    data: { lastUsedAt: new Date() },
  });

  return {
    ok: true as const,
    companyId: keyRow.companyId,
    keyId: keyRow.id,
    keyName: keyRow.name,
  };
}
