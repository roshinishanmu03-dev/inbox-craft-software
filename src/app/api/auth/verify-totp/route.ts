import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { verifySecret, verifySignedPayload } from "@/lib/crypto";
import {
  createSessionForUser,
  getRequestContext,
  PENDING_AUTH_COOKIE_NAME,
  recordAuditLog,
  roleHomePath,
} from "@/lib/auth";
import { verifyTotpCode } from "@/lib/totp";
import { buildRateLimitResponse, consumeRateLimit, getClientIpFromRequest } from "@/lib/rate-limit";

const totpSchema = z.object({
  code: z.string().trim().min(6, "Code is required."),
  useRecoveryCode: z.boolean().optional().default(false),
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
      key: `auth:verify-totp:${getClientIpFromRequest(req)}`,
      limit: 40,
      windowMs: 60_000,
    });
    if (!rl.ok) {
      return buildRateLimitResponse(rl);
    }

    const cookieStore = await cookies();
    const pending = verifySignedPayload<PendingAuthPayload>(
      cookieStore.get(PENDING_AUTH_COOKIE_NAME)?.value,
    );

    if (!pending || (pending.step !== "TOTP_SETUP" && pending.step !== "TOTP_VERIFY")) {
      return NextResponse.json(
        { error: "Your sign-in session expired. Please sign in again." },
        { status: 401 },
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = totpSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid code." },
        { status: 400 },
      );
    }

    const user = await prisma.user.findUnique({ where: { id: pending.userId } });
    if (!user || user.role !== Role.ROOT_ADMIN || user.status !== UserStatus.ACTIVE) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 403 });
    }

    const ctx = await getRequestContext();

    if (pending.step === "TOTP_SETUP") {
      if (!user.totpSecret || !verifyTotpCode(user.totpSecret, parsed.data.code)) {
        return NextResponse.json(
          { error: "Invalid authenticator code. Check your app and try again." },
          { status: 400 },
        );
      }

      await prisma.user.update({
        where: { id: user.id },
        data: { totpEnabled: true },
      });

      await recordAuditLog({
        companyId: null,
        actorId: user.id,
        action: "ROOT_TOTP_ENROLLED",
        targetType: "User",
        targetId: user.id,
        ipAddress: ctx.ipAddress,
      });

      await createSessionForUser(user, ctx);
      return NextResponse.json({
        step: "AUTHENTICATED",
        redirectTo: roleHomePath(user.role),
      });
    }

    // TOTP_VERIFY step
    if (parsed.data.useRecoveryCode) {
      const candidate = parsed.data.code.trim().toUpperCase();
      const unusedCodes = await prisma.recoveryCode.findMany({
        where: { userId: user.id, usedAt: null },
      });

      let matchedId: string | null = null;
      for (const rc of unusedCodes) {
        if (await verifySecret(rc.codeHash, candidate)) {
          matchedId = rc.id;
          break;
        }
      }

      if (!matchedId) {
        return NextResponse.json(
          { error: "Invalid or already used recovery code." },
          { status: 400 },
        );
      }

      const claimed = await prisma.recoveryCode.updateMany({
        where: { id: matchedId, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (claimed.count === 0) {
        return NextResponse.json(
          { error: "Recovery code has already been used." },
          { status: 400 },
        );
      }

      await recordAuditLog({
        companyId: null,
        actorId: user.id,
        action: "ROOT_RECOVERY_CODE_USED",
        targetType: "RecoveryCode",
        targetId: matchedId,
        ipAddress: ctx.ipAddress,
      });
    } else {
      if (!user.totpSecret || !verifyTotpCode(user.totpSecret, parsed.data.code)) {
        return NextResponse.json({ error: "Invalid authenticator code." }, { status: 400 });
      }
    }

    await createSessionForUser(user, ctx);
    return NextResponse.json({
      step: "AUTHENTICATED",
      redirectTo: user.mustChangePassword ? "/change-password" : roleHomePath(user.role),
    });
  } catch (err) {
    console.error("[auth/verify-totp] Error:", err);
    return NextResponse.json({ error: "Unable to verify authenticator code." }, { status: 500 });
  }
}
