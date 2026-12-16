import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { Role } from "@prisma/client";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { validateDateString, getCompanyTimezoneAndThreshold } from "@/lib/analytics";

const createShareSchema = z.object({
  title: z.string().trim().min(2).max(150),
  reportType: z.enum(["DAILY", "OVERVIEW"]).default("DAILY"),
  reportDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  shareWithManager: z.boolean().default(false),
  shareWithStaff: z.boolean().default(false),
});

export async function GET() {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const tenantDb = forTenant(auth.user.companyId);
  const shares = await tenantDb.reportShare.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
    include: {
      createdBy: { select: { name: true, email: true } },
    },
  });

  return NextResponse.json({
    shares: shares.map((s) => ({
      ...s,
      reportDate: s.reportDate.toISOString().slice(0, 10),
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
      revokedAt: s.revokedAt ? s.revokedAt.toISOString() : null,
      expiresAt: s.expiresAt ? s.expiresAt.toISOString() : null,
    })),
  });
}

export async function POST(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = createShareSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid share payload." },
      { status: 400 },
    );
  }

  const companyId = auth.user.companyId;
  const cfg = await getCompanyTimezoneAndThreshold(companyId);
  const dateStr = validateDateString(parsed.data.reportDate, cfg.timezone);
  const tenantDb = forTenant(companyId);

  const share = await tenantDb.reportShare.create({
    data: {
      companyId,
      createdById: auth.user.id,
      title: parsed.data.title,
      token: crypto.randomBytes(16).toString("hex"),
      reportType: parsed.data.reportType,
      reportDate: new Date(`${dateStr}T00:00:00.000Z`),
      shareWithManager: parsed.data.shareWithManager,
      shareWithStaff: parsed.data.shareWithStaff,
      isRevoked: false,
    },
    include: {
      createdBy: { select: { name: true, email: true } },
    },
  });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action: "REPORT_SHARED",
    targetType: "ReportShare",
    targetId: share.id,
    metadata: {
      reportType: share.reportType,
      reportDate: dateStr,
      shareWithManager: share.shareWithManager,
      shareWithStaff: share.shareWithStaff,
    },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json(
    {
      share: {
        ...share,
        reportDate: share.reportDate.toISOString().slice(0, 10),
        createdAt: share.createdAt.toISOString(),
        updatedAt: share.updatedAt.toISOString(),
        revokedAt: null,
        expiresAt: null,
      },
    },
    { status: 201 },
  );
}
