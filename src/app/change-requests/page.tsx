import { Suspense } from "react";
import { Role } from "@prisma/client";
import { requireAuth, roleHomePath } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { AppShell } from "@/components/AppShell";
import { ChangeRequestsClient } from "@/components/ChangeRequestsClient";

async function ChangeRequestsContent() {
  const auth = await requireAuth({ roles: [Role.HR, Role.MANAGER, Role.STAFF] });
  const companyId = auth.user.companyId!;
  const tenantDb = forTenant(companyId);

  const requests = await tenantDb.changeRequest.findMany({
    where: auth.user.role === Role.HR ? {} : { requestedById: auth.user.id },
    orderBy: { updatedAt: "desc" },
    take: 100,
    include: {
      requestedBy: { select: { id: true, name: true, email: true, role: true } },
    },
  });

  const homeHref = roleHomePath(auth.user.role);

  return (
    <AppShell
      userName={auth.user.name}
      userEmail={auth.user.email}
      userRole={auth.user.role}
      companyName={auth.company?.name ?? "Company"}
      homeHref={homeHref}
    >
      <ChangeRequestsClient
        companyName={auth.company?.name ?? "Company"}
        currentUserId={auth.user.id}
        homeHref={homeHref}
        initialRequests={requests.map((r) => ({
          ...r,
          updatedByRootAt: r.updatedByRootAt ? r.updatedByRootAt.toISOString() : null,
          requesterRepliedAt: r.requesterRepliedAt ? r.requesterRepliedAt.toISOString() : null,
          createdAt: r.createdAt.toISOString(),
          updatedAt: r.updatedAt.toISOString(),
        }))}
      />
    </AppShell>
  );
}

export default function ChangeRequestsPage() {
  return (
    <Suspense fallback={<div className="p-8 ic-muted text-sm">Loading change requests…</div>}>
      <ChangeRequestsContent />
    </Suspense>
  );
}
