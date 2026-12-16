import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sha256 } from "@/lib/crypto";
import {
  clearSessionCookie,
  getRequestContext,
  PENDING_AUTH_COOKIE_NAME,
  recordAuditLog,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";

export async function POST() {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const ctx = await getRequestContext();

  if (rawToken) {
    const tokenHash = sha256(rawToken);
    const session = await prisma.session.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (session) {
      await prisma.session.delete({ where: { id: session.id } }).catch(() => undefined);
      await recordAuditLog({
        companyId: session.user.companyId,
        actorId: session.user.id,
        action: "LOGOUT",
        targetType: "User",
        targetId: session.user.id,
        ipAddress: ctx.ipAddress,
      });
    }
  }

  const res = NextResponse.json({ ok: true });
  clearSessionCookie(res);
  res.cookies.delete(PENDING_AUTH_COOKIE_NAME);
  return res;
}
