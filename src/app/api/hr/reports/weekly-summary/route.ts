import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { requireApiAuth } from "@/lib/auth";
import { sendWeeklySummaryToHr } from "@/lib/analytics";

export async function POST() {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const result = await sendWeeklySummaryToHr(auth.user.companyId, auth.user.id);
  return NextResponse.json(result);
}
