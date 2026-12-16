import { NextResponse } from "next/server";
import { z } from "zod";
import { Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { generateOneTimePassword, hashSecret } from "@/lib/crypto";
import {
  getRequestContext,
  recordAuditLog,
  requireApiAuth,
  revokeAllUserSessions,
} from "@/lib/auth";

const patchUserSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("CHANGE_ROLE"),
    role: z.enum(["HR", "MANAGER", "STAFF"]),
  }),
  z.object({
    action: z.literal("SET_STATUS"),
    status: z.enum(["ACTIVE", "INACTIVE"]),
  }),
  z.object({
    action: z.literal("RESET_PASSWORD"),
  }),
]);

export async function PATCH(req: Request, context: { params: Promise<{ userId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.ROOT_ADMIN] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  const { userId } = await context.params;
  const target = await prisma.user.findUnique({ where: { id: userId } });
  if (!target) {
    return NextResponse.json({ error: "User not found." }, { status: 404 });
  }

  if (target.role === Role.ROOT_ADMIN || target.companyId === null) {
    return NextResponse.json(
      { error: "Cannot modify platform root admin via company user management." },
      { status: 403 },
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = patchUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid update payload." },
      { status: 400 },
    );
  }

  const ctx = await getRequestContext();

  if (parsed.data.action === "CHANGE_ROLE") {
    const updated = await prisma.user.update({
      where: { id: target.id },
      data: { role: parsed.data.role as Role },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        status: true,
        mustChangePassword: true,
      },
    });

    await recordAuditLog({
      companyId: target.companyId,
      actorId: auth.user.id,
      action: "USER_ROLE_CHANGED",
      targetType: "User",
      targetId: target.id,
      metadata: { fromRole: target.role, toRole: parsed.data.role },
      ipAddress: ctx.ipAddress,
    });

    return NextResponse.json({ user: updated });
  }

  if (parsed.data.action === "SET_STATUS") {
    const nextStatus = parsed.data.status as UserStatus;
    const updated = await prisma.user.update({
      where: { id: target.id },
      data: { status: nextStatus },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        status: true,
        mustChangePassword: true,
      },
    });

    if (nextStatus === UserStatus.INACTIVE) {
      await revokeAllUserSessions(target.id);
    }

    await recordAuditLog({
      companyId: target.companyId,
      actorId: auth.user.id,
      action: nextStatus === UserStatus.ACTIVE ? "USER_REACTIVATED" : "USER_DEACTIVATED",
      targetType: "User",
      targetId: target.id,
      metadata: { status: nextStatus },
      ipAddress: ctx.ipAddress,
    });

    return NextResponse.json({ user: updated });
  }

  // RESET_PASSWORD
  const oneTimePassword = generateOneTimePassword(14);
  const passwordHash = await hashSecret(oneTimePassword);

  const updated = await prisma.user.update({
    where: { id: target.id },
    data: {
      passwordHash,
      mustChangePassword: true,
      failedLoginAttempts: 0,
      lockedUntil: null,
    },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      status: true,
      mustChangePassword: true,
    },
  });

  await revokeAllUserSessions(target.id);

  await recordAuditLog({
    companyId: target.companyId,
    actorId: auth.user.id,
    action: "ADMIN_PASSWORD_RESET",
    targetType: "User",
    targetId: target.id,
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ user: updated, oneTimePassword });
}
