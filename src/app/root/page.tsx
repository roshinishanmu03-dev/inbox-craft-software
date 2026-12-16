import { Suspense } from "react";
import { MailStatus, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/auth";
import { getMonthWindowStart } from "@/lib/company-limits";
import { AppShell } from "@/components/AppShell";
import { RootConsoleClient } from "@/components/RootConsoleClient";

async function RootConsoleContent() {
  const auth = await requireAuth({ roles: [Role.ROOT_ADMIN] });
  const monthStart = getMonthWindowStart();

  const [companies, monthlyUsageRows, changeRequests] = await Promise.all([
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
    prisma.changeRequest.findMany({
      orderBy: { createdAt: "desc" },
      take: 200,
      include: {
        company: { select: { id: true, name: true, slug: true, isActive: true, plan: true } },
        requestedBy: { select: { id: true, name: true, email: true, role: true } },
      },
    }),
  ]);

  const usageMap = new Map<string, number>();
  for (const row of monthlyUsageRows) {
    usageMap.set(row.companyId, row._sum.recipientCount ?? 0);
  }

  const serializedCompanies = companies.map((c) => ({
    ...c,
    usedEmailsThisMonth: usageMap.get(c.id) ?? 0,
    supportAccessGrantedAt: c.supportAccessGrantedAt
      ? c.supportAccessGrantedAt.toISOString()
      : null,
    lastActivityAt: c.lastActivityAt.toISOString(),
    createdAt: c.createdAt.toISOString(),
  }));

  const serializedRequests = changeRequests.map((r) => ({
    id: r.id,
    title: r.title,
    details: r.details,
    status: r.status,
    rootNote: r.rootNote,
    rootQuestion: r.rootQuestion,
    requesterReply: r.requesterReply,
    updatedByRootAt: r.updatedByRootAt ? r.updatedByRootAt.toISOString() : null,
    requesterRepliedAt: r.requesterRepliedAt ? r.requesterRepliedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    company: r.company,
    requestedBy: r.requestedBy,
  }));

  return (
    <AppShell
      userName={auth.user.name}
      userEmail={auth.user.email}
      userRole={auth.user.role}
      companyName={null}
      homeHref="/root"
    >
      <RootConsoleClient
        initialCompanies={serializedCompanies}
        initialChangeRequests={serializedRequests}
      />
    </AppShell>
  );
}

export default function RootConsolePage() {
  return (
    <Suspense fallback={<div className="p-8 ic-muted text-sm">Loading Root Console…</div>}>
      <RootConsoleContent />
    </Suspense>
  );
}
