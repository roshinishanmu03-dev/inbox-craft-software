import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { hashSecret, sha256 } from "@/lib/crypto";
import { getRequestContext, recordAuditLog, revokeAllUserSessions } from "@/lib/auth";
import { buildRateLimitResponse, consumeRateLimit, getClientIpFromRequest } from "@/lib/rate-limit";

const resetSchema = z.object({
  token: z.string().trim().min(10, "Reset token is required."),
  newPassword: z
    .string()
    .min(10, "Password must be at least 10 characters.")
    .max(128, "Password must be at most 128 characters."),
});

export async function POST(req: Request) {
  const rl = consumeRateLimit({
    key: `auth:reset:${getClientIpFromRequest(req)}`,
    limit: 20,
    windowMs: 60_000,
  });
  if (!rl.ok) {
    return buildRateLimitResponse(rl);
  }

  const body = await req.json().catch(() => null);
  const parsed = resetSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid reset request." },
      { status: 400 },
    );
  }

  const now = new Date();
  const tokenHash = sha256(parsed.data.token);
  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!record || record.usedAt !== null || record.expiresAt <= now) {
    return NextResponse.json(
      { error: "This reset link is invalid, expired, or has already been used." },
      { status: 400 },
    );
  }

  // Atomically claim the single-use token
  const claimed = await prisma.passwordResetToken.updateMany({
    where: { id: record.id, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });

  if (claimed.count === 0) {
    return NextResponse.json({ error: "This reset link has already been used." }, { status: 400 });
  }

  const newHash = await hashSecret(parsed.data.newPassword);
  await prisma.user.update({
    where: { id: record.userId },
    data: {
      passwordHash: newHash,
      mustChangePassword: false,
      failedLoginAttempts: 0,
      lockedUntil: null,
    },
  });

  await revokeAllUserSessions(record.userId);

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId: record.user.companyId,
    actorId: record.userId,
    action: "PASSWORD_RESET_COMPLETED",
    targetType: "User",
    targetId: record.userId,
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({
    ok: true,
    message: "Password reset complete. You can now sign in with your new password.",
  });
}
