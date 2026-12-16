import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { requireApiAuth } from "@/lib/auth";
import { type AnalyticsScopeView } from "@/lib/analytics";
import {
  generateExportCsv,
  getAuthorizedSharedReport,
  type CsvExportTable,
} from "@/lib/shared-reports";

const ALLOWED_TABLES = new Set<CsvExportTable>([
  "funnel",
  "by_recipient_company",
  "by_person",
  "by_hour",
  "announcements",
  "daily_why_not_sent",
  "daily_by_person",
  "daily_by_company",
  "daily_last_7_days",
]);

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
  const table = (url.searchParams.get("table") || "") as CsvExportTable;
  if (!ALLOWED_TABLES.has(table)) {
    return NextResponse.json({ error: "Invalid export table parameter." }, { status: 400 });
  }

  const scope = (
    (url.searchParams.get("scope") || "ALL").toUpperCase() === "EXTERNAL"
      ? "EXTERNAL"
      : (url.searchParams.get("scope") || "ALL").toUpperCase() === "INTERNAL"
        ? "INTERNAL"
        : "ALL"
  ) as AnalyticsScopeView;

  const { filename, csv } = await generateExportCsv({
    companyId: auth.user.companyId!,
    table,
    date: access.share.reportDate,
    scope,
  });

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
