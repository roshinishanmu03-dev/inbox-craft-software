import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { requireApiAuth } from "@/lib/auth";
import { getStaffWorkspaceData } from "@/lib/staff-data";

export async function GET() {
  const guard = await requireApiAuth({ roles: [Role.STAFF] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const data = await getStaffWorkspaceData(auth.user.companyId, auth.user.id, auth.user.email);
  return NextResponse.json(data);
}
