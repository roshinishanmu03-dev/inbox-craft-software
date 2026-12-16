import { NextResponse } from "next/server";
import { z } from "zod";
import { CompanyPlan, MailStatus, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { createDefaultMailTypeRules } from "@/lib/mail-rules";
import { getPrismaErrorCode } from "@/lib/tenant";
import { getMonthWindowStart, PLAN_DEFAULTS } from "@/lib/company-limits";

const createCompanySchema = z.object({
  name: z.string().trim().min(2, "Company name must be at least 2 characters.").max(100),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]+$/, "Slug must contain only lowercase letters, numbers, and hyphens.")
    .min(2)
    .max(60),
  domain: z.string().trim().toLowerCase().max(120).optional().or(z.literal("")),
  plan: z.nativeEnum(CompanyPlan).optional(),
});

export async function GET() {
  const guard = await requireApiAuth({ roles: [Role.ROOT_ADMIN] });
  if (!guard.ok) return guard.response;

  const monthStart = getMonthWindowStart();

  const [companies, monthlyUsageRows] = await Promise.all([
    prisma.company.findMany({
      orderBy: { createdAt: "desc" },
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
        _count: {
          select: {
            users: true,
            mails: true,
            mailTypeRules: true,
          },
        },
      },
    }),
    prisma.mail.groupBy({
      by: ["companyId"],
      where: {
        createdAt: { gte: monthStart },
        status: { notIn: [MailStatus.DRAFT, MailStatus.REJECTED] },
      },
      _sum: { recipientCount: true },
    }),
  ]);

  const usageMap = new Map<string, number>();
  for (const row of monthlyUsageRows) {
    usageMap.set(row.companyId, row._sum.recipientCount ?? 0);
  }

  return NextResponse.json({
    companies: companies.map((c) => ({
      ...c,
      usedEmailsThisMonth: usageMap.get(c.id) ?? 0,
    })),
  });
}

export async function POST(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.ROOT_ADMIN] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  const body = await req.json().catch(() => null);
  const parsed = createCompanySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid company details." },
      { status: 400 },
    );
  }

  const plan = parsed.data.plan ?? CompanyPlan.STARTER;
  const defaults = PLAN_DEFAULTS[plan];
  const ctx = await getRequestContext();

  try {
    const company = await prisma.$transaction(async (tx) => {
      const created = await tx.company.create({
        data: {
          name: parsed.data.name,
          slug: parsed.data.slug,
          domain: parsed.data.domain || null,
          plan,
          maxUsers: defaults.maxUsers,
          monthlyEmailLimit: defaults.monthlyEmailLimit,
          isActive: true,
          lastActivityAt: new Date(),
        },
      });

      await tx.companySettings.create({
        data: {
          companyId: created.id,
          timezone: "UTC",
          defaultSenderName: `${created.name} Team`,
          dailyReportHour: 18,
        },
      });

      await createDefaultMailTypeRules(tx, created.id);

      return created;
    });

    await recordAuditLog({
      companyId: company.id,
      actorId: auth.user.id,
      action: "COMPANY_CREATED",
      targetType: "Company",
      targetId: company.id,
      metadata: { name: company.name, slug: company.slug, plan: company.plan },
      ipAddress: ctx.ipAddress,
    });

    return NextResponse.json({ company }, { status: 201 });
  } catch (err) {
    if (getPrismaErrorCode(err) === "P2002") {
      return NextResponse.json(
        { error: "A company with that slug already exists." },
        { status: 409 },
      );
    }
    console.error("[root/companies] Create error:", err);
    return NextResponse.json({ error: "Unable to create company." }, { status: 500 });
  }
}
