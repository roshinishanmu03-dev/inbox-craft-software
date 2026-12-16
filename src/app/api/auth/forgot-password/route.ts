import { NextResponse } from "next/server";
import { z } from "zod";
import { UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { generateOpaqueToken, sha256 } from "@/lib/crypto";
import { getAppUrl } from "@/lib/env";
import { getRequestContext, recordAuditLog } from "@/lib/auth";
import { sendPasswordResetEmail } from "@/lib/mailer";
import { buildRateLimitResponse, consumeRateLimit, getClientIpFromRequest } from "@/lib/rate-limit";

const forgotSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address."),
});

export async function POST(req: Request) {
  const rl = consumeRateLimit({
    key: `auth:forgot:${getClientIpFromRequest(req)}`,
    limit: 20,
    windowMs: 60_000,
  });
  if (!rl.ok) {
    return buildRateLimitResponse(rl);
  }

  const body = await req.json().catch(() => null);
  const parsed = forgotSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid email." },
      { status: 400 },
    );
  }

  const email = parsed.data.email.toLowerCase();
  const user = await prisma.user.findUnique({
    where: { email },
    include: { company: true },
  });

  if (user && user.status === UserStatus.ACTIVE && (!user.company || user.company.isActive)) {
    const now = new Date();
    const rawToken = generateOpaqueToken(32);
    const tokenHash = sha256(rawToken);
    const ctx = await getRequestContext();

    await prisma.$transaction(async (tx) => {
      await tx.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: now },
      });
      await tx.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt: new Date(now.getTime() + 30 * 60 * 1000),
        },
      });
    });

    const resetUrl = `${getAppUrl()}/reset-password?token=${encodeURIComponent(rawToken)}`;
    await sendPasswordResetEmail(user.email, user.name, resetUrl);

    await recordAuditLog({
      companyId: user.companyId,
      actorId: user.id,
      action: "PASSWORD_RESET_REQUESTED",
      targetType: "User",
      targetId: user.id,
      ipAddress: ctx.ipAddress,
    });
  }

  return NextResponse.json({
    message: "If an active account exists for that email, a single-use reset link has been sent.",
  });
}
