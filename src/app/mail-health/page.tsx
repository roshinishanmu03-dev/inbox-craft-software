import { Suspense } from "react";
import Link from "next/link";
import { Role } from "@prisma/client";
import { requireAuth } from "@/lib/auth";
import { getCompanyMailHealth } from "@/lib/mail-health";
import { AppShell } from "@/components/AppShell";
import { MailHealthPanel } from "@/components/MailHealthPanel";

async function MailHealthContent() {
  const auth = await requireAuth({ roles: [Role.HR] });
  const health = await getCompanyMailHealth(auth.user.companyId!);

  return (
    <AppShell
      userName={auth.user.name}
      userEmail={auth.user.email}
      userRole={auth.user.role}
      companyName={auth.company?.name ?? "Company"}
      homeHref="/hr"
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <Link href="/hr" className="text-xs font-semibold text-[var(--brand)] hover:underline">
              &larr; Back to HR Dashboard
            </Link>
            <h1 className="text-2xl font-bold tracking-tight pt-1">
              {health.companyName} — Mail Health &amp; Suppression
            </h1>
          </div>
        </div>
        <MailHealthPanel initialHealth={health} />
      </div>
    </AppShell>
  );
}

export default function MailHealthPage() {
  return (
    <Suspense fallback={<div className="p-8 ic-muted text-sm">Loading mail health checks…</div>}>
      <MailHealthContent />
    </Suspense>
  );
}
