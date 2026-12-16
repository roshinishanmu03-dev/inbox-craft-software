import { NextResponse } from "next/server";
import { z } from "zod";
import { ApprovalLevel, Role } from "@prisma/client";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";

const upsertRuleSchema = z.object({
  type: z.string().trim().min(2, "Mail type name is required.").max(100),
  level: z.enum(["MANAGER", "HR"]),
});

export async function GET() {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const tenantDb = forTenant(auth.user.companyId);
  const rules = await tenantDb.mailTypeRule.findMany({
    orderBy: [{ level: "asc" }, { type: "asc" }],
    select: { id: true, type: true, level: true, createdAt: true, updatedAt: true },
  });

  return NextResponse.json({ rules });
}

export async function POST(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = upsertRuleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid rule payload." },
      { status: 400 },
    );
  }

  const companyId = auth.user.companyId;
  const tenantDb = forTenant(companyId);
  const normalizedType = parsed.data.type.toLowerCase();

  const existing = await tenantDb.mailTypeRule.findFirst({
    where: { type: normalizedType },
  });

  const rule = existing
    ? await tenantDb.mailTypeRule.update({
        where: { id: existing.id },
        data: { level: parsed.data.level as ApprovalLevel },
      })
    : await tenantDb.mailTypeRule.create({
        data: {
          companyId,
          type: normalizedType,
          level: parsed.data.level as ApprovalLevel,
        },
      });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action: "MAIL_TYPE_RULE_SAVED",
    targetType: "MailTypeRule",
    targetId: rule.id,
    metadata: { type: rule.type, level: rule.level },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ rule }, { status: existing ? 200 : 201 });
}

export async function PATCH(req: Request) {
  return POST(req);
}
