import { NextResponse } from "next/server";
import { Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createSessionForUser, getRequestContext, roleHomePath } from "@/lib/auth";
import { logError } from "@/lib/logger";

const DEMO_ROLES: Record<string, Role> = {
  hr: Role.HR,
  manager: Role.MANAGER,
  employee: Role.STAFF,
};

export async function POST(req: Request) {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Demo sign-in is not available." }, { status: 403 });
  }

  try {
    const body = await req.json().catch(() => null);
    const roleKey = typeof body?.role === "string" ? body.role.toLowerCase() : "";
    const role = DEMO_ROLES[roleKey];

    if (!role) {
      return NextResponse.json({ error: "Invalid demo role." }, { status: 400 });
    }

    const user = await prisma.user.findFirst({
      where: { role, status: UserStatus.ACTIVE },
      include: { company: true },
      orderBy: { createdAt: "asc" },
    });

    if (!user || !user.company || !user.company.isActive) {
      return NextResponse.json({ error: "Demo account is not seeded." }, { status: 404 });
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { mustChangePassword: false },
    });

    const ctx = await getRequestContext();
    await createSessionForUser(user, ctx);

    return NextResponse.json({ redirectTo: roleHomePath(role) });
  } catch (err) {
    logError("auth_demo_unexpected_error", err);
    return NextResponse.json({ error: "Unable to start demo sign-in." }, { status: 500 });
  }
}
