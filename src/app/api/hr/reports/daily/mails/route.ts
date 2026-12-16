import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { requireApiAuth } from "@/lib/auth";
import { getDailyReportMails } from "@/lib/analytics";

export async function GET(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const url = new URL(req.url);
  const result = await getDailyReportMails({
    companyId: auth.user.companyId,
    date: url.searchParams.get("date"),
    status: url.searchParams.get("status"),
    authorId: url.searchParams.get("authorId"),
    recipientCompany: url.searchParams.get("recipientCompany"),
    scope: url.searchParams.get("scope"),
    page: Number(url.searchParams.get("page") || "1"),
    limit: Number(url.searchParams.get("limit") || "50"),
  });

  return NextResponse.json(result);
}
