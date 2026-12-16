import { NextResponse } from "next/server";
import { z } from "zod";
import { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";

const supportAccessSchema = z.object({
  enabled: z.boolean(),
});

export async function POST(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = supportAccessSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }

  const now = new Date();
  const ctx = await getRequestContext();

  const updated = await prisma.company.update({
    where: { id: auth.user.companyId },
    data: {
      supportAccessEnabled: parsed.data.enabled,
      supportAccessGrantedAt: parsed.data.enabled ? now : null,
      supportAccessGrantedById: parsed.data.enabled ? auth.user.id : null,
    },
    select: {
      id: true,
      supportAccessEnabled: true,
      supportAccessGrantedAt: true,
    },
  });

  await recordAuditLog({
    companyId: auth.user.companyId,
    actorId: auth.user.id,
    action: parsed.data.enabled ? "SUPPORT_ACCESS_GRANTED" : "SUPPORT_ACCESS_REVOKED",
    targetType: "Company",
    targetId: auth.user.companyId,
    metadata: { enabled: parsed.data.enabled },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ company: updated });
}
