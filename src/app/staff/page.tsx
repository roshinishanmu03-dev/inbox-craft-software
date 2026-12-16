import { Suspense } from "react";
import { Role } from "@prisma/client";
import { requireAuth } from "@/lib/auth";
import { getStaffWorkspaceData } from "@/lib/staff-data";
import { AppShell } from "@/components/AppShell";
import { StaffWorkspaceClient } from "@/components/StaffWorkspaceClient";

async function StaffHomeContent() {
  const auth = await requireAuth({ roles: [Role.STAFF] });
  const companyId = auth.user.companyId!;
  const initialData = await getStaffWorkspaceData(companyId, auth.user.id, auth.user.email);

  return (
    <AppShell
      userName={auth.user.name}
      userEmail={auth.user.email}
      userRole={auth.user.role}
      companyName={auth.company?.name ?? "Company"}
      homeHref="/staff"
    >
      <StaffWorkspaceClient
        initialData={{
          ...initialData,
          automations: initialData.automations.map((a) => ({
            ...a,
            configJson: (a.configJson as Record<string, unknown>) || {},
          })),
        }}
        companyName={auth.company?.name ?? "Company"}
        userEmail={auth.user.email}
      />
    </AppShell>
  );
}

export default function StaffPage() {
  return (
    <Suspense fallback={<div className="p-8 ic-muted text-sm">Loading Staff Workspace…</div>}>
      <StaffHomeContent />
    </Suspense>
  );
}
