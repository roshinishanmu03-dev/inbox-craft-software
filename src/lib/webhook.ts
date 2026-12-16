import crypto from "node:crypto";

const DEFAULT_TOLERANCE_SECONDS = 300;

function decodeWebhookSecret(secret: string): Buffer {
  const trimmed = secret.trim();
  const raw = trimmed.startsWith("whsec_") ? trimmed.slice(6) : trimmed;
  return Buffer.from(raw, "base64");
}

export function signResendWebhookPayload(input: {
  svixId: string;
  svixTimestamp: string;
  rawBody: string;
  secret: string;
}): string {
  const key = decodeWebhookSecret(input.secret);
  const toSign = `${input.svixId}.${input.svixTimestamp}.${input.rawBody}`;
  const sig = crypto.createHmac("sha256", key).update(toSign, "utf8").digest("base64");
  return `v1,${sig}`;
}

export function verifyResendWebhookSignature(input: {
  rawBody: string;
  svixId: string | null;
  svixTimestamp: string | null;
  svixSignature: string | null;
  secret: string | undefined;
  toleranceSeconds?: number;
}): boolean {
  if (!input.secret || !input.svixId || !input.svixTimestamp || !input.svixSignature) {
    return false;
  }

  const tsNum = Number(input.svixTimestamp);
  if (!Number.isFinite(tsNum)) {
    return false;
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  const tolerance = input.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
  if (Math.abs(nowSeconds - tsNum) > tolerance) {
    return false;
  }

  const key = decodeWebhookSecret(input.secret);
  const toSign = `${input.svixId}.${input.svixTimestamp}.${input.rawBody}`;
  const expectedSig = crypto.createHmac("sha256", key).update(toSign, "utf8").digest("base64");
  const expectedBuf = Buffer.from(expectedSig);

  const signatures = input.svixSignature.split(/\s+/).filter(Boolean);
  for (const entry of signatures) {
    const [version, candidate] = entry.split(",", 2);
    if (version !== "v1" || !candidate) continue;
    const candidateBuf = Buffer.from(candidate);
    if (
      candidateBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(candidateBuf, expectedBuf)
    ) {
      return true;
    }
  }

  return false;
}
