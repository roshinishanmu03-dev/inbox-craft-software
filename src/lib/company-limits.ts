import { CompanyPlan, MailStatus, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export const PLAN_DEFAULTS: Record<CompanyPlan, { maxUsers: number; monthlyEmailLimit: number }> = {
  STARTER: { maxUsers: 25, monthlyEmailLimit: 10_000 },
  GROWTH: { maxUsers: 100, monthlyEmailLimit: 50_000 },
  ENTERPRISE: { maxUsers: 500, monthlyEmailLimit: 250_000 },
};

export interface CompanyUsageSummary {
  companyId: string;
  isActive: boolean;
  plan: CompanyPlan;
  maxUsers: number;
  monthlyEmailLimit: number;
  usedUsers: number;
  activeUsers: number;
  usedEmailsThisMonth: number;
  remainingUsers: number;
  remainingEmailsThisMonth: number;
}

export function getMonthWindowStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
}

export async function getCompanyPlanAndUsage(
  companyId: string,
): Promise<CompanyUsageSummary | null> {
  const monthStart = getMonthWindowStart();

  const [company, usedUsers, activeUsers, monthlyMailAgg] = await Promise.all([
    prisma.company.findUnique({
      where: { id: companyId },
      select: {
        id: true,
        isActive: true,
        plan: true,
        maxUsers: true,
        monthlyEmailLimit: true,
      },
    }),
    prisma.user.count({ where: { companyId } }),
    prisma.user.count({ where: { companyId, status: UserStatus.ACTIVE } }),
    prisma.mail.aggregate({
      where: {
        companyId,
        createdAt: { gte: monthStart },
        status: { notIn: [MailStatus.DRAFT, MailStatus.REJECTED] },
      },
      _sum: { recipientCount: true },
    }),
  ]);

  if (!company) return null;

  const usedEmailsThisMonth = monthlyMailAgg._sum.recipientCount ?? 0;

  return {
    companyId: company.id,
    isActive: company.isActive,
    plan: company.plan,
    maxUsers: company.maxUsers,
    monthlyEmailLimit: company.monthlyEmailLimit,
    usedUsers,
    activeUsers,
    usedEmailsThisMonth,
    remainingUsers: Math.max(0, company.maxUsers - usedUsers),
    remainingEmailsThisMonth: Math.max(0, company.monthlyEmailLimit - usedEmailsThisMonth),
  };
}

export async function assertCompanyActiveAndUserQuota(
  companyId: string,
  additionalUsers = 1,
): Promise<
  { ok: true; usage: CompanyUsageSummary } | { ok: false; status: number; error: string }
> {
  const usage = await getCompanyPlanAndUsage(companyId);
  if (!usage) {
    return { ok: false, status: 404, error: "Company not found." };
  }
  if (!usage.isActive) {
    return {
      ok: false,
      status: 403,
      error: "Company account is suspended. Contact the platform administrator.",
    };
  }
  if (usage.usedUsers + additionalUsers > usage.maxUsers) {
    return {
      ok: false,
      status: 403,
      error: `User limit reached for ${usage.plan} plan (${usage.usedUsers}/${usage.maxUsers} users). Ask the platform administrator to upgrade your plan.`,
    };
  }
  return { ok: true, usage };
}

export async function assertCompanyActiveAndMonthlyEmailQuota(
  companyId: string,
  additionalRecipients: number,
): Promise<
  { ok: true; usage: CompanyUsageSummary } | { ok: false; status: number; error: string }
> {
  const usage = await getCompanyPlanAndUsage(companyId);
  if (!usage) {
    return { ok: false, status: 404, error: "Company not found." };
  }
  if (!usage.isActive) {
    return {
      ok: false,
      status: 403,
      error: "Company account is suspended. Sending and submissions are paused.",
    };
  }
  const safeAdd = Math.max(0, additionalRecipients);
  if (safeAdd > 0 && usage.usedEmailsThisMonth + safeAdd > usage.monthlyEmailLimit) {
    return {
      ok: false,
      status: 403,
      error: `Monthly email quota exceeded for ${usage.plan} plan (${usage.usedEmailsThisMonth}/${usage.monthlyEmailLimit} used this month, requested +${safeAdd}).`,
    };
  }
  return { ok: true, usage };
}
