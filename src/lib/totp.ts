import * as OTPAuth from "otpauth";
import QRCode from "qrcode";

const ISSUER = "Inbox Craft";

export async function createTotpEnrollment(email: string) {
  const secret = new OTPAuth.Secret({ size: 20 });
  const totp = new OTPAuth.TOTP({
    issuer: ISSUER,
    label: email,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret,
  });
  const uri = totp.toString();
  const qrDataUrl = await QRCode.toDataURL(uri, { width: 220, margin: 1 });
  return {
    secretBase32: secret.base32,
    uri,
    qrDataUrl,
  };
}

export function verifyTotpCode(secretBase32: string, code: string): boolean {
  const sanitized = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(sanitized)) return false;

  const totp = new OTPAuth.TOTP({
    issuer: ISSUER,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secretBase32),
  });

  const delta = totp.validate({ token: sanitized, window: 1 });
  return delta !== null;
}
