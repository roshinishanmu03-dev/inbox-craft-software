import { NextResponse } from "next/server";
import { z } from "zod";
import { Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { generateNumericOtp, hashSecret, signPayload, verifySecret } from "@/lib/crypto";
import {
  getRequestContext,
  LOCKOUT_MINUTES,
  MAX_FAILED_ATTEMPTS_ROOT,
  MAX_FAILED_ATTEMPTS_STANDARD,
  PENDING_AUTH_COOKIE_NAME,
  recordAuditLog,
} from "@/lib/auth";
import { sendLoginOtpEmail } from "@/lib/mailer";
import { buildRateLimitResponse, consumeRateLimit, getClientIpFromRequest } from "@/lib/rate-limit";
import { logError } from "@/lib/logger";

const loginSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address."),
  password: z.string().min(1, "Password is required."),
});

function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return email;
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

export async function POST(req: Request) {
  try {
    const rl = consumeRateLimit({
      key: `auth:login:${getClientIpFromRequest(req)}`,
      limit: 60,
      windowMs: 60_000,
    });
    if (!rl.ok) {
      return buildRateLimitResponse(rl);
    }

    const body = await req.json().catch(() => null);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid credentials payload." },
        { status: 400 },
      );
    }

    const email = parsed.data.email.toLowerCase();
    const { password } = parsed.data;
    const ctx = await getRequestContext();

    const user = await prisma.user.findUnique({
      where: { email },
      include: { company: true },
    });

    if (!user) {
      return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
    }

    if (user.company && !user.company.isActive) {
      return NextResponse.json(
        { error: "Company account is suspended. Contact the platform administrator." },
        { status: 403 },
      );
    }

    if (user.status !== UserStatus.ACTIVE) {
      return NextResponse.json(
        { error: "This account is deactivated. Contact your administrator." },
        { status: 403 },
      );
    }

    const now = new Date();
    if (user.lockedUntil && user.lockedUntil > now) {
      const remainingMin = Math.max(
        1,
        Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 60000),
      );
      return NextResponse.json(
        {
          error: `Account temporarily locked due to too many failed attempts. Try again in ${remainingMin} minute(s).`,
        },
        { status: 423 },
      );
    }

    const validPassword = await verifySecret(user.passwordHash, password);
    if (!validPassword) {
      const maxAttempts =
        user.role === Role.ROOT_ADMIN ? MAX_FAILED_ATTEMPTS_ROOT : MAX_FAILED_ATTEMPTS_STANDARD;
      const nextAttempts = user.failedLoginAttempts + 1;
      const shouldLock = nextAttempts >= maxAttempts;
      const lockedUntil = shouldLock ? new Date(now.getTime() + LOCKOUT_MINUTES * 60 * 1000) : null;

      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: shouldLock ? 0 : nextAttempts,
          lockedUntil,
        },
      });

      await recordAuditLog({
        companyId: user.companyId,
        actorId: user.id,
        action: shouldLock ? "ACCOUNT_LOCKED" : "LOGIN_FAILED",
        targetType: "User",
        targetId: user.id,
        metadata: { attempts: nextAttempts, maxAttempts },
        ipAddress: ctx.ipAddress,
      });

      if (shouldLock) {
        return NextResponse.json(
          {
            error: `Too many wrong password attempts. Account locked for ${LOCKOUT_MINUTES} minutes.`,
          },
          { status: 423 },
        );
      }

      return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
    }

    // Password valid: clear lockout counters and issue single-use email OTP
    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });

    await prisma.emailOtp.updateMany({
      where: { userId: user.id, purpose: "LOGIN", consumedAt: null },
      data: { consumedAt: now },
    });

    const otpCode = generateNumericOtp(6);
    const codeHash = await hashSecret(otpCode);
    const otpRecord = await prisma.emailOtp.create({
      data: {
        userId: user.id,
        codeHash,
        purpose: "LOGIN",
        expiresAt: new Date(now.getTime() + 10 * 60 * 1000),
      },
    });

    await sendLoginOtpEmail(user.email, user.name, otpCode);

    const pendingToken = signPayload(
      {
        userId: user.id,
        otpId: otpRecord.id,
        step: "EMAIL_OTP",
        deviceFingerprint: ctx.deviceFingerprint,
      },
      15 * 60,
    );

    const res = NextResponse.json({
      step: "EMAIL_OTP",
      maskedEmail: maskEmail(user.email),
    });

    res.cookies.set(PENDING_AUTH_COOKIE_NAME, pendingToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 15 * 60,
    });

    return res;
  } catch (err) {
    logError("auth_login_unexpected_error", err);
    return NextResponse.json({ error: "Unable to process sign-in request." }, { status: 500 });
  }
}
