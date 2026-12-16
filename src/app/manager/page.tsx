import { Suspense } from "react";
import { Role } from "@prisma/client";
import { requireAuth } from "@/lib/auth";
import { getManagerWorkspaceData } from "@/lib/manager-data";
import { AppShell } from "@/components/AppShell";
import { ManagerWorkspaceClient } from "@/components/ManagerWorkspaceClient";

async function ManagerHomeContent() {
  const auth = await requireAuth({ roles: [Role.MANAGER] });
  const companyId = auth.user.companyId!;
  const initialData = await getManagerWorkspaceData(companyId, auth.user.id);

  return (
    <AppShell
      userName={auth.user.name}
      userEmail={auth.user.email}
      userRole={auth.user.role}
      companyName={auth.company?.name ?? "Company"}
      homeHref="/manager"
    >
      <ManagerWorkspaceClient
        initialData={initialData}
        companyName={auth.company?.name ?? "Company"}
        userEmail={auth.user.email}
      />
    </AppShell>
  );
}

export default function ManagerPage() {
  return (
    <Suspense fallback={<div className="p-8 ic-muted text-sm">Loading Manager Workspace…</div>}>
      <ManagerHomeContent />
    </Suspense>
  );
}
