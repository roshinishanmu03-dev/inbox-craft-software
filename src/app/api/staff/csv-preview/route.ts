import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { requireApiAuth } from "@/lib/auth";
import { parseRecipientsCsv } from "@/lib/csv";

export async function POST(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.STAFF] });
  if (!guard.ok) return guard.response;

  const contentType = req.headers.get("content-type") || "";
  let csvText = "";

  if (contentType.includes("multipart/form-data")) {
    const formData = await req.formData().catch(() => null);
    const file = formData?.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "CSV file is required." }, { status: 400 });
    }
    csvText = await file.text();
  } else {
    const body = (await req.json().catch(() => null)) as { csvText?: unknown } | null;
    if (!body || typeof body.csvText !== "string") {
      return NextResponse.json({ error: "csvText is required." }, { status: 400 });
    }
    csvText = body.csvText;
  }

  const parsed = parseRecipientsCsv(csvText);
  return NextResponse.json(parsed);
}
