import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { requireApiAuth } from "@/lib/auth";
import { getAuthorizedSharedReport } from "@/lib/shared-reports";

export async function GET(_req: Request, context: { params: Promise<{ shareId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.HR, Role.MANAGER, Role.STAFF] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  const { shareId } = await context.params;
  const access = await getAuthorizedSharedReport({
    shareId,
    userId: auth.user.id,
    userRole: auth.user.role,
    companyId: auth.user.companyId,
  });

  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  return NextResponse.json(access);
}
