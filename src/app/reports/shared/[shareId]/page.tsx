import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { Role } from "@prisma/client";
import { requireAuth } from "@/lib/auth";
import { getAuthorizedSharedReport } from "@/lib/shared-reports";
import { AppShell } from "@/components/AppShell";
import { SharedReportClient } from "@/components/SharedReportClient";

async function SharedReportContent({
  paramsPromise,
}: {
  paramsPromise: Promise<{ shareId: string }>;
}) {
  const { shareId } = await paramsPromise;
  const auth = await requireAuth({ roles: [Role.HR, Role.MANAGER, Role.STAFF] });
  const homeHref =
    auth.user.role === Role.HR ? "/hr" : auth.user.role === Role.MANAGER ? "/manager" : "/staff";

  const access = await getAuthorizedSharedReport({
    shareId,
    userId: auth.user.id,
    userRole: auth.user.role,
    companyId: auth.user.companyId,
  });

  if (!access.ok) {
    if (access.status === 403) {
      redirect("/forbidden");
    }
    notFound();
  }

  return (
    <AppShell
      userName={auth.user.name}
      userEmail={auth.user.email}
      userRole={auth.user.role}
      companyName={auth.company?.name ?? "Company"}
      homeHref={homeHref}
    >
      <SharedReportClient
        homeHref={homeHref}
        userRole={auth.user.role}
        share={access.share}
        analytics={access.kind === "OVERVIEW" ? access.analytics : undefined}
        daily={access.kind === "DAILY" ? access.daily : undefined}
      />
    </AppShell>
  );
}

export default function SharedReportPage({ params }: { params: Promise<{ shareId: string }> }) {
  return (
    <Suspense fallback={<div className="p-8 ic-muted text-sm">Loading shared report…</div>}>
      <SharedReportContent paramsPromise={params} />
    </Suspense>
  );
}
