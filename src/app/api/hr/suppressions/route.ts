import { NextResponse } from "next/server";
import { z } from "zod";
import { Role } from "@prisma/client";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";

const addSuppressionSchema = z.object({
  email: z.string().trim().email("Valid email address is required."),
  reason: z.string().trim().min(2).max(200).default("MANUAL"),
});

export async function GET() {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const tenantDb = forTenant(auth.user.companyId);
  const suppressions = await tenantDb.suppressionEntry.findMany({
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { id: true, email: true, reason: true, createdAt: true },
  });

  return NextResponse.json({
    suppressions: suppressions.map((s) => ({ ...s, createdAt: s.createdAt.toISOString() })),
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
  const parsed = addSuppressionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid email address." },
      { status: 400 },
    );
  }

  const email = parsed.data.email.toLowerCase();
  const tenantDb = forTenant(auth.user.companyId);

  const entry = await tenantDb.suppressionEntry.upsert({
    where: {
      companyId_email: { companyId: auth.user.companyId, email },
    },
    update: { reason: parsed.data.reason },
    create: {
      companyId: auth.user.companyId,
      email,
      reason: parsed.data.reason,
      createdById: auth.user.id,
    },
    select: { id: true, email: true, reason: true, createdAt: true },
  });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId: auth.user.companyId,
    actorId: auth.user.id,
    action: "SUPPRESSION_ADDED_BY_HR",
    targetType: "SuppressionEntry",
    targetId: entry.id,
    metadata: { email, reason: parsed.data.reason },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json(
    { entry: { ...entry, createdAt: entry.createdAt.toISOString() } },
    { status: 201 },
  );
}
