import { NextResponse } from "next/server";
import { z } from "zod";
import { Role } from "@prisma/client";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { createCompanyWebhookKey } from "@/lib/webhook-keys";

const createKeySchema = z.object({
  name: z.string().trim().min(2).max(100),
});

export async function GET() {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const tenantDb = forTenant(auth.user.companyId);
  const keys = await tenantDb.companyWebhookKey.findMany({
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      keyPrefix: true,
      isActive: true,
      lastUsedAt: true,
      createdAt: true,
    },
  });

  return NextResponse.json({
    keys: keys.map((k) => ({
      ...k,
      lastUsedAt: k.lastUsedAt ? k.lastUsedAt.toISOString() : null,
      createdAt: k.createdAt.toISOString(),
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
  const parsed = createKeySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Valid key name required." },
      { status: 400 },
    );
  }

  const { key, signingSecret } = await createCompanyWebhookKey({
    companyId: auth.user.companyId,
    actorId: auth.user.id,
    name: parsed.data.name,
  });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId: auth.user.companyId,
    actorId: auth.user.id,
    action: "WEBHOOK_API_KEY_CREATED",
    targetType: "CompanyWebhookKey",
    targetId: key.id,
    metadata: { name: key.name, keyPrefix: key.keyPrefix },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json(
    {
      key: {
        ...key,
        lastUsedAt: null,
        createdAt: key.createdAt.toISOString(),
      },
      signingSecret,
    },
    { status: 201 },
  );
}
