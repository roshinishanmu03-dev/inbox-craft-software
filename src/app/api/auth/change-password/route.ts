import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { hashSecret, verifySecret } from "@/lib/crypto";
import { getRequestContext, recordAuditLog, requireApiAuth, roleHomePath } from "@/lib/auth";

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required."),
  newPassword: z
    .string()
    .min(10, "New password must be at least 10 characters.")
    .max(128, "Password must be at most 128 characters."),
});

export async function POST(req: Request) {
  const guard = await requireApiAuth({ allowMustChangePassword: true });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  const body = await req.json().catch(() => null);
  const parsed = changePasswordSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid password input." },
      { status: 400 },
    );
  }

  const user = await prisma.user.findUnique({ where: { id: auth.user.id } });
  if (!user) {
    return NextResponse.json({ error: "User not found." }, { status: 404 });
  }

  const currentMatches = await verifySecret(user.passwordHash, parsed.data.currentPassword);
  if (!currentMatches) {
    return NextResponse.json({ error: "Current password is incorrect." }, { status: 400 });
  }

  if (parsed.data.currentPassword === parsed.data.newPassword) {
    return NextResponse.json(
      { error: "New password must be different from your current password." },
      { status: 400 },
    );
  }

  const newHash = await hashSecret(parsed.data.newPassword);
  const ctx = await getRequestContext();

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: {
        passwordHash: newHash,
        mustChangePassword: false,
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });
    // Revoke all other sessions
    await tx.session.deleteMany({
      where: {
        userId: user.id,
        id: { not: auth.sessionId },
      },
    });
  });

  await recordAuditLog({
    companyId: user.companyId,
    actorId: user.id,
    action: "PASSWORD_CHANGED",
    targetType: "User",
    targetId: user.id,
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({
    ok: true,
    redirectTo: roleHomePath(user.role),
  });
}
