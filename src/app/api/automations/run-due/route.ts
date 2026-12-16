import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { requireApiAuth } from "@/lib/auth";
import { runDueScheduledAutomations } from "@/lib/automation-engine";

export async function POST() {
  const guard = await requireApiAuth({ roles: [Role.HR, Role.MANAGER] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const results = await runDueScheduledAutomations(auth.user.companyId);
  return NextResponse.json({ processedCount: results.length, results });
}
