import { NextResponse } from "next/server";
import { z } from "zod";
import { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { getCompanyMailHealth } from "@/lib/mail-health";

const updateMailHealthSchema = z.object({
  domain: z.string().trim().min(2).max(150),
  dkimSelector: z.string().trim().min(1).max(60).optional(),
});

export async function GET(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const url = new URL(req.url);
  const overrideDomain = url.searchParams.get("domain");
  const health = await getCompanyMailHealth(auth.user.companyId, overrideDomain);
  return NextResponse.json({ health });
}

export async function PATCH(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = updateMailHealthSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid domain configuration." },
      { status: 400 },
    );
  }

  const normalizedDomain = parsed.data.domain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");

  await prisma.company.update({
    where: { id: auth.user.companyId },
    data: { domain: normalizedDomain },
  });

  if (parsed.data.dkimSelector) {
    await prisma.companySettings.upsert({
      where: { companyId: auth.user.companyId },
      update: { dkimSelector: parsed.data.dkimSelector.toLowerCase() },
      create: {
        companyId: auth.user.companyId,
        dkimSelector: parsed.data.dkimSelector.toLowerCase(),
      },
    });
  }

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId: auth.user.companyId,
    actorId: auth.user.id,
    action: "MAIL_HEALTH_DOMAIN_UPDATED",
    targetType: "Company",
    targetId: auth.user.companyId,
    metadata: { domain: normalizedDomain, dkimSelector: parsed.data.dkimSelector || null },
    ipAddress: ctx.ipAddress,
  });

  const health = await getCompanyMailHealth(auth.user.companyId);
  return NextResponse.json({ health });
}
