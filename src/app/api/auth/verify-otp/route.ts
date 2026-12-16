import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  generateRecoveryCodes,
  hashSecret,
  signPayload,
  verifySecret,
  verifySignedPayload,
} from "@/lib/crypto";
import {
  createSessionForUser,
  getRequestContext,
  PENDING_AUTH_COOKIE_NAME,
  roleHomePath,
} from "@/lib/auth";
import { createTotpEnrollment } from "@/lib/totp";
import { buildRateLimitResponse, consumeRateLimit, getClientIpFromRequest } from "@/lib/rate-limit";

const otpSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Please enter the 6-digit email verification code."),
});

interface PendingAuthPayload extends Record<string, unknown> {
  userId: string;
  otpId: string;
  step: "EMAIL_OTP" | "TOTP_SETUP" | "TOTP_VERIFY";
  deviceFingerprint: string;
}

export async function POST(req: Request) {
  try {
    const rl = consumeRateLimit({
      key: `auth:verify-otp:${getClientIpFromRequest(req)}`,
      limit: 60,
      windowMs: 60_000,
    });
    if (!rl.ok) {
      return buildRateLimitResponse(rl);
    }

    const cookieStore = await cookies();
    const pendingRaw = cookieStore.get(PENDING_AUTH_COOKIE_NAME)?.value;
    const pending = verifySignedPayload<PendingAuthPayload>(pendingRaw);

    if (!pending || pending.step !== "EMAIL_OTP") {
      return NextResponse.json(
        { error: "Your sign-in session expired. Please sign in again." },
        { status: 401 },
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = otpSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid verification code." },
        { status: 400 },
      );
    }

    const now = new Date();
    const otpRecord = await prisma.emailOtp.findUnique({
      where: { id: pending.otpId },
      include: { user: { include: { company: true } } },
    });

    if (
      !otpRecord ||
      otpRecord.userId !== pending.userId ||
      otpRecord.consumedAt !== null ||
      otpRecord.expiresAt <= now
    ) {
      return NextResponse.json(
        { error: "Verification code expired or already used. Please sign in again." },
        { status: 400 },
      );
    }

    const user = otpRecord.user;
    if (user.status !== UserStatus.ACTIVE || (user.company && !user.company.isActive)) {
      return NextResponse.json({ error: "This account is deactivated." }, { status: 403 });
    }

    const validOtp = await verifySecret(otpRecord.codeHash, parsed.data.code);
    if (!validOtp) {
      const nextAttempts = otpRecord.attempts + 1;
      const exhausted = nextAttempts >= 5;
      await prisma.emailOtp.update({
        where: { id: otpRecord.id },
        data: {
          attempts: nextAttempts,
          consumedAt: exhausted ? now : null,
        },
      });

      if (exhausted) {
        const res = NextResponse.json(
          { error: "Too many invalid codes. Please sign in again." },
          { status: 400 },
        );
        res.cookies.delete(PENDING_AUTH_COOKIE_NAME);
        return res;
      }

      return NextResponse.json({ error: "Incorrect verification code." }, { status: 400 });
    }

    await prisma.emailOtp.update({
      where: { id: otpRecord.id },
      data: { consumedAt: now },
    });

    const ctx = await getRequestContext();

    if (user.role === Role.ROOT_ADMIN) {
      if (!user.totpEnabled || !user.totpSecret) {
        const enrollment = await createTotpEnrollment(user.email);
        const recoveryCodes = generateRecoveryCodes(8);

        await prisma.$transaction(async (tx) => {
          await tx.user.update({
            where: { id: user.id },
            data: { totpSecret: enrollment.secretBase32, totpEnabled: false },
          });
          await tx.recoveryCode.deleteMany({ where: { userId: user.id } });
          await tx.recoveryCode.createMany({
            data: await Promise.all(
              recoveryCodes.map(async (c) => ({
                userId: user.id,
                codeHash: await hashSecret(c),
              })),
            ),
          });
        });

        const nextPending = signPayload(
          {
            userId: user.id,
            otpId: otpRecord.id,
            step: "TOTP_SETUP",
            deviceFingerprint: ctx.deviceFingerprint,
          },
          15 * 60,
        );

        const res = NextResponse.json({
          step: "TOTP_SETUP",
          qrDataUrl: enrollment.qrDataUrl,
          secretBase32: enrollment.secretBase32,
          recoveryCodes,
        });
        res.cookies.set(PENDING_AUTH_COOKIE_NAME, nextPending, {
          httpOnly: true,
          sameSite: "lax",
          secure: process.env.NODE_ENV === "production",
          path: "/",
          maxAge: 15 * 60,
        });
        return res;
      }

      const nextPending = signPayload(
        {
          userId: user.id,
          otpId: otpRecord.id,
          step: "TOTP_VERIFY",
          deviceFingerprint: ctx.deviceFingerprint,
        },
        10 * 60,
      );

      const res = NextResponse.json({ step: "TOTP_VERIFY" });
      res.cookies.set(PENDING_AUTH_COOKIE_NAME, nextPending, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 10 * 60,
      });
      return res;
    }

    await createSessionForUser(user, ctx);

    return NextResponse.json({
      step: "AUTHENTICATED",
      redirectTo: user.mustChangePassword ? "/change-password" : roleHomePath(user.role),
    });
  } catch (err) {
    console.error("[auth/verify-otp] Unexpected error:", err);
    return NextResponse.json({ error: "Unable to verify code." }, { status: 500 });
  }
}
