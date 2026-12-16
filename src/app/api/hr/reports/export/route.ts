import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { requireApiAuth } from "@/lib/auth";
import { type AnalyticsScopeView } from "@/lib/analytics";
import { generateExportCsv, type CsvExportTable } from "@/lib/shared-reports";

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

export async function GET(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const url = new URL(req.url);
  const table = (url.searchParams.get("table") || "") as CsvExportTable;
  if (!ALLOWED_TABLES.has(table)) {
    return NextResponse.json({ error: "Invalid export table parameter." }, { status: 400 });
  }

  const rawScope = (url.searchParams.get("scope") || "ALL").toUpperCase();
  const scope: AnalyticsScopeView =
    rawScope === "EXTERNAL" || rawScope === "INTERNAL" ? rawScope : "ALL";
  const date = url.searchParams.get("date");

  const { filename, csv } = await generateExportCsv({
    companyId: auth.user.companyId,
    table,
    date,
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
