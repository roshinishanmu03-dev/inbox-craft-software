import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { requireApiAuth } from "@/lib/auth";
import { getAuthorizedMailDetail } from "@/lib/mail-access";

export async function GET(_req: Request, context: { params: Promise<{ mailId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.STAFF, Role.MANAGER, Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  const { mailId } = await context.params;
  const access = await getAuthorizedMailDetail(mailId, {
    id: auth.user.id,
    role: auth.user.role,
    companyId: auth.user.companyId,
  });

  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  return NextResponse.json({ mail: access.mail });
}
