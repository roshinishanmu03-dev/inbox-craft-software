import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { requireApiAuth } from "@/lib/auth";
import { getAuthorizedSharedReport } from "@/lib/shared-reports";
import { getDailyReportMails } from "@/lib/analytics";

export async function GET(req: Request, context: { params: Promise<{ shareId: string }> }) {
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

  const url = new URL(req.url);
  const mails = await getDailyReportMails({
    companyId: auth.user.companyId!,
    date: access.share.reportDate,
    status: url.searchParams.get("status"),
    authorId: url.searchParams.get("authorId"),
    recipientCompany: url.searchParams.get("recipientCompany"),
    scope: url.searchParams.get("scope"),
    page: Number(url.searchParams.get("page") || "1"),
    limit: Number(url.searchParams.get("limit") || "50"),
  });

  return NextResponse.json(mails);
}
