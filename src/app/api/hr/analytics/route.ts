import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { requireApiAuth } from "@/lib/auth";
import { getHrAnalytics, type AnalyticsScopeView } from "@/lib/analytics";

export async function GET(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const url = new URL(req.url);
  const rawScope = (url.searchParams.get("scope") || "ALL").toUpperCase();
  const scopeView: AnalyticsScopeView =
    rawScope === "EXTERNAL" || rawScope === "INTERNAL" ? rawScope : "ALL";

  const analytics = await getHrAnalytics(auth.user.companyId, scopeView);
  return NextResponse.json({ analytics });
}
