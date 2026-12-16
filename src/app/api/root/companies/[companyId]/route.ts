import { NextResponse } from "next/server";
import { z } from "zod";
import { CompanyPlan, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { getCompanyPlanAndUsage } from "@/lib/company-limits";

const patchCompanySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("SUSPEND"),
    reason: z.string().trim().max(500).optional(),
  }),
  z.object({
    action: z.literal("REACTIVATE"),
  }),
  z.object({
    action: z.literal("UPDATE_PLAN"),
    plan: z.nativeEnum(CompanyPlan),
    maxUsers: z.number().int().min(1).max(100000),
    monthlyEmailLimit: z.number().int().min(1).max(50000000),
  }),
]);

export async function GET(_req: Request, context: { params: Promise<{ companyId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.ROOT_ADMIN] });
  if (!guard.ok) return guard.response;

  const { companyId } = await context.params;
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: {
      id: true,
      name: true,
      slug: true,
      domain: true,
      plan: true,
      maxUsers: true,
      monthlyEmailLimit: true,
      isActive: true,
      supportAccessEnabled: true,
      supportAccessGrantedAt: true,
      lastActivityAt: true,
      createdAt: true,
    },
  });

  if (!company) {
    return NextResponse.json({ error: "Company not found." }, { status: 404 });
  }

  const tenantDb = forTenant(companyId);

  const [users, settings, mailTypeRules, mailStatusCounts, templateCount, auditLogs, usage] =
    await Promise.all([
      tenantDb.user.findMany({
        orderBy: [{ role: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          status: true,
          mustChangePassword: true,
          lastLoginAt: true,
          createdAt: true,
        },
      }),
      tenantDb.companySettings.findFirst(),
      tenantDb.mailTypeRule.findMany({
        orderBy: [{ level: "asc" }, { type: "asc" }],
      }),
      tenantDb.mail.groupBy({
        by: ["status"],
        _count: { _all: true },
      }),
      tenantDb.template.count(),
      tenantDb.auditLog.findMany({
        orderBy: { createdAt: "desc" },
        take: 40,
        include: {
          actor: { select: { id: true, name: true, email: true, role: true } },
        },
      }),
      getCompanyPlanAndUsage(companyId),
    ]);

  const mailCountsByStatus = mailStatusCounts.map((row) => ({
    status: row.status,
    count: row._count._all,
  }));
  const totalMails = mailCountsByStatus.reduce((acc, item) => acc + item.count, 0);

  return NextResponse.json({
    company,
    usage,
    users,
    settings,
    mailTypeRules,
    numbers: {
      userCount: users.length,
      activeUserCount: users.filter((u) => u.status === "ACTIVE").length,
      totalMails,
      templateCount,
      mailCountsByStatus,
    },
    auditLogs,
  });
}

export async function PATCH(req: Request, context: { params: Promise<{ companyId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.ROOT_ADMIN] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  const { companyId } = await context.params;
  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) {
    return NextResponse.json({ error: "Company not found." }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  const parsed = patchCompanySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid company update." },
      { status: 400 },
    );
  }

  const ctx = await getRequestContext();

  if (parsed.data.action === "SUSPEND") {
    const [updated] = await prisma.$transaction([
      prisma.company.update({
        where: { id: companyId },
        data: { isActive: false },
      }),
      prisma.session.deleteMany({
        where: { user: { companyId } },
      }),
    ]);

    await recordAuditLog({
      companyId,
      actorId: auth.user.id,
      action: "COMPANY_SUSPENDED",
      targetType: "Company",
      targetId: companyId,
      metadata: { reason: parsed.data.reason || null },
      ipAddress: ctx.ipAddress,
    });

    const usage = await getCompanyPlanAndUsage(companyId);
    return NextResponse.json({ company: updated, usage });
  }

  if (parsed.data.action === "REACTIVATE") {
    const updated = await prisma.company.update({
      where: { id: companyId },
      data: { isActive: true, lastActivityAt: new Date() },
    });

    await recordAuditLog({
      companyId,
      actorId: auth.user.id,
      action: "COMPANY_REACTIVATED",
      targetType: "Company",
      targetId: companyId,
      ipAddress: ctx.ipAddress,
    });

    const usage = await getCompanyPlanAndUsage(companyId);
    return NextResponse.json({ company: updated, usage });
  }

  const updated = await prisma.company.update({
    where: { id: companyId },
    data: {
      plan: parsed.data.plan,
      maxUsers: parsed.data.maxUsers,
      monthlyEmailLimit: parsed.data.monthlyEmailLimit,
    },
  });

  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action: "COMPANY_PLAN_UPDATED",
    targetType: "Company",
    targetId: companyId,
    metadata: {
      plan: parsed.data.plan,
      maxUsers: parsed.data.maxUsers,
      monthlyEmailLimit: parsed.data.monthlyEmailLimit,
    },
    ipAddress: ctx.ipAddress,
  });

  const usage = await getCompanyPlanAndUsage(companyId);
  return NextResponse.json({ company: updated, usage });
}
