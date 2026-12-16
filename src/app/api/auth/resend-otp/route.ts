import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { generateNumericOtp, hashSecret, signPayload, verifySignedPayload } from "@/lib/crypto";
import { PENDING_AUTH_COOKIE_NAME } from "@/lib/auth";
import { sendLoginOtpEmail } from "@/lib/mailer";

interface PendingAuthPayload extends Record<string, unknown> {
  userId: string;
  otpId: string;
  step: string;
  deviceFingerprint: string;
}

export async function POST() {
  try {
    const cookieStore = await cookies();
    const pending = verifySignedPayload<PendingAuthPayload>(
      cookieStore.get(PENDING_AUTH_COOKIE_NAME)?.value,
    );

    if (!pending || pending.step !== "EMAIL_OTP") {
      return NextResponse.json(
        { error: "Your sign-in session expired. Please sign in again." },
        { status: 401 },
      );
    }

    const user = await prisma.user.findUnique({ where: { id: pending.userId } });
    if (!user) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }

    const latestOtp = await prisma.emailOtp.findFirst({
      where: { userId: user.id, purpose: "LOGIN" },
      orderBy: { createdAt: "desc" },
    });

    const now = new Date();
    if (latestOtp && now.getTime() - latestOtp.createdAt.getTime() < 20_000) {
      return NextResponse.json(
        { error: "Please wait a few seconds before requesting another code." },
        { status: 429 },
      );
    }

    await prisma.emailOtp.updateMany({
      where: { userId: user.id, purpose: "LOGIN", consumedAt: null },
      data: { consumedAt: now },
    });

    const otpCode = generateNumericOtp(6);
    const codeHash = await hashSecret(otpCode);
    const newOtp = await prisma.emailOtp.create({
      data: {
        userId: user.id,
        codeHash,
        purpose: "LOGIN",
        expiresAt: new Date(now.getTime() + 10 * 60 * 1000),
      },
    });

    await sendLoginOtpEmail(user.email, user.name, otpCode);

    const nextPending = signPayload(
      {
        userId: user.id,
        otpId: newOtp.id,
        step: "EMAIL_OTP",
        deviceFingerprint: pending.deviceFingerprint,
      },
      15 * 60,
    );

    const res = NextResponse.json({ ok: true });
    res.cookies.set(PENDING_AUTH_COOKIE_NAME, nextPending, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 15 * 60,
    });
    return res;
  } catch (err) {
    console.error("[auth/resend-otp] Error:", err);
    return NextResponse.json({ error: "Unable to resend verification code." }, { status: 500 });
  }
}
