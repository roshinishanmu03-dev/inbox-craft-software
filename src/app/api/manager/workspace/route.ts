import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { requireApiAuth } from "@/lib/auth";
import { getManagerWorkspaceData } from "@/lib/manager-data";

export async function GET() {
  const guard = await requireApiAuth({ roles: [Role.MANAGER] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const data = await getManagerWorkspaceData(auth.user.companyId, auth.user.id);
  return NextResponse.json(data);
}
