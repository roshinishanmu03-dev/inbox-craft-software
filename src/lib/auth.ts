import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { Prisma, Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { generateOpaqueToken, sha256 } from "@/lib/crypto";
import { getInactivityTimeoutMs } from "@/lib/env";
import { sendNewDeviceAlertEmail } from "@/lib/mailer";

export const SESSION_COOKIE_NAME = "ic_session";
export const PENDING_AUTH_COOKIE_NAME = "ic_pending_auth";

export const MAX_FAILED_ATTEMPTS_STANDARD = 5;
export const MAX_FAILED_ATTEMPTS_ROOT = 3;
export const LOCKOUT_MINUTES = 15;
export const SESSION_TTL_HOURS = 12;

export interface AuthenticatedContext {
  sessionId: string;
  user: {
    id: string;
    email: string;
    name: string;
    role: Role;
    companyId: string | null;
    status: UserStatus;
    mustChangePassword: boolean;
    totpEnabled: boolean;
  };
  company: {
    id: string;
    name: string;
    slug: string;
    supportAccessEnabled: boolean;
  } | null;
}

export function roleHomePath(role: Role): string {
  switch (role) {
    case Role.ROOT_ADMIN:
      return "/root";
    case Role.HR:
      return "/hr";
    case Role.MANAGER:
      return "/manager";
    case Role.STAFF:
      return "/staff";
  }
}

export async function getRequestContext() {
  const hdrs = await headers();
  const userAgent = hdrs.get("user-agent") || "Unknown browser";
  const forwardedFor = hdrs.get("x-forwarded-for");
  const realIp = hdrs.get("x-real-ip");
  const ipAddress = (forwardedFor ? forwardedFor.split(",")[0]?.trim() : realIp) || "127.0.0.1";
  const deviceFingerprint = sha256(userAgent.trim().toLowerCase());
  return { userAgent, ipAddress, deviceFingerprint };
}

export async function recordAuditLog(input: {
  companyId: string | null;
  actorId: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
}) {
  await prisma.auditLog.create({
    data: {
      companyId: input.companyId,
      actorId: input.actorId,
      action: input.action,
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      metadata: (input.metadata ?? {}) as Prisma.InputJsonValue,
      ipAddress: input.ipAddress ?? null,
    },
  });

  if (input.companyId) {
    await prisma.company
      .update({
        where: { id: input.companyId },
        data: { lastActivityAt: new Date() },
      })
      .catch(() => undefined);
  }
}

export async function getCurrentSession(options?: {
  touchActivity?: boolean;
}): Promise<AuthenticatedContext | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken) return null;

  const tokenHash = sha256(rawToken);
  const session = await prisma.session.findUnique({
    where: { tokenHash },
    include: {
      user: {
        include: {
          company: true,
        },
      },
    },
  });

  if (!session) return null;

  const now = new Date();
  const inactivityMs = getInactivityTimeoutMs();
  const isExpired = session.expiresAt <= now;
  const isInactive = now.getTime() - session.lastActivityAt.getTime() > inactivityMs;
  const userInactive = session.user.status !== UserStatus.ACTIVE;
  const companyInactive = session.user.company ? !session.user.company.isActive : false;
  const invalidTenantLink =
    (session.user.role === Role.ROOT_ADMIN && session.user.companyId !== null) ||
    (session.user.role !== Role.ROOT_ADMIN && session.user.companyId === null);

  if (isExpired || isInactive || userInactive || companyInactive || invalidTenantLink) {
    await prisma.session.delete({ where: { id: session.id } }).catch(() => undefined);
    return null;
  }

  const touch = options?.touchActivity ?? true;
  if (touch && now.getTime() - session.lastActivityAt.getTime() >= 30_000) {
    await prisma.session
      .update({
        where: { id: session.id },
        data: { lastActivityAt: now },
      })
      .catch(() => undefined);

    if (session.user.companyId) {
      await prisma.company
        .update({
          where: { id: session.user.companyId },
          data: { lastActivityAt: now },
        })
        .catch(() => undefined);
    }
  }

  return {
    sessionId: session.id,
    user: {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name,
      role: session.user.role,
      companyId: session.user.companyId,
      status: session.user.status,
      mustChangePassword: session.user.mustChangePassword,
      totpEnabled: session.user.totpEnabled,
    },
    company: session.user.company
      ? {
          id: session.user.company.id,
          name: session.user.company.name,
          slug: session.user.company.slug,
          supportAccessEnabled: session.user.company.supportAccessEnabled,
        }
      : null,
  };
}

export async function requireAuth(options?: {
  allowMustChangePassword?: boolean;
  roles?: Role[];
}): Promise<AuthenticatedContext> {
  const auth = await getCurrentSession();
  if (!auth) {
    redirect("/login");
  }

  if (!options?.allowMustChangePassword && auth.user.mustChangePassword) {
    redirect("/change-password");
  }

  if (options?.roles && !options.roles.includes(auth.user.role)) {
    redirect("/forbidden");
  }

  return auth;
}

export async function requireApiAuth(options?: {
  allowMustChangePassword?: boolean;
  roles?: Role[];
}): Promise<
  | { ok: true; auth: AuthenticatedContext }
  | { ok: false; response: NextResponse<{ error: string }> }
> {
  const auth = await getCurrentSession();
  if (!auth) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Authentication required." }, { status: 401 }),
    };
  }

  if (!options?.allowMustChangePassword && auth.user.mustChangePassword) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Password change required before accessing this resource." },
        { status: 403 },
      ),
    };
  }

  if (options?.roles && !options.roles.includes(auth.user.role)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Forbidden: insufficient role permissions." },
        { status: 403 },
      ),
    };
  }

  return { ok: true, auth };
}

export async function createSessionForUser(
  user: { id: string; email: string; name: string; role: Role; companyId: string | null },
  ctx: { userAgent: string; ipAddress: string; deviceFingerprint: string },
) {
  const rawToken = generateOpaqueToken(32);
  const tokenHash = sha256(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_HOURS * 60 * 60 * 1000);

  await prisma.session.create({
    data: {
      userId: user.id,
      tokenHash,
      deviceFingerprint: ctx.deviceFingerprint,
      userAgent: ctx.userAgent.slice(0, 300),
      ipAddress: ctx.ipAddress,
      lastActivityAt: now,
      expiresAt,
    },
  });

  await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: now },
  });

  // Check if device is known; alert if new
  const existingDevice = await prisma.knownDevice.findUnique({
    where: {
      userId_fingerprintHash: {
        userId: user.id,
        fingerprintHash: ctx.deviceFingerprint,
      },
    },
  });

  if (!existingDevice) {
    await prisma.knownDevice.create({
      data: {
        userId: user.id,
        fingerprintHash: ctx.deviceFingerprint,
        userAgent: ctx.userAgent.slice(0, 300),
        ipAddress: ctx.ipAddress,
        firstSeenAt: now,
        lastSeenAt: now,
      },
    });

    await sendNewDeviceAlertEmail(user.email, user.name, {
      userAgent: ctx.userAgent,
      ipAddress: ctx.ipAddress,
      timestamp: now.toISOString(),
    }).catch((err) => {
      console.error("[auth] Failed to send new device alert email:", err);
    });

    await recordAuditLog({
      companyId: user.companyId,
      actorId: user.id,
      action: "NEW_DEVICE_LOGIN",
      targetType: "User",
      targetId: user.id,
      metadata: { userAgent: ctx.userAgent, ipAddress: ctx.ipAddress },
      ipAddress: ctx.ipAddress,
    });
  } else {
    await prisma.knownDevice.update({
      where: { id: existingDevice.id },
      data: { lastSeenAt: now, ipAddress: ctx.ipAddress },
    });
  }

  await recordAuditLog({
    companyId: user.companyId,
    actorId: user.id,
    action: "LOGIN_SUCCESS",
    targetType: "User",
    targetId: user.id,
    metadata: { role: user.role },
    ipAddress: ctx.ipAddress,
  });

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });

  cookieStore.delete(PENDING_AUTH_COOKIE_NAME);
}

export async function revokeAllUserSessions(userId: string) {
  await prisma.session.deleteMany({ where: { userId } });
}

export function clearSessionCookie(res: NextResponse) {
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}
