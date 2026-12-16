import { Suspense } from "react";
import { redirect } from "next/navigation";
import { requireAuth, roleHomePath } from "@/lib/auth";
import { ChangePasswordForm } from "@/components/ChangePasswordForm";
import { ThemeToggle } from "@/components/ThemeToggle";

async function ChangePasswordGate() {
  const auth = await requireAuth({ allowMustChangePassword: true });
  if (!auth.user.mustChangePassword) {
    redirect(roleHomePath(auth.user.role));
  }
  return <ChangePasswordForm userName={auth.user.name} />;
}

export default function ChangePasswordPage() {
  return (
    <div className="min-h-screen flex flex-col">
      <header className="flex justify-end p-4">
        <ThemeToggle />
      </header>
      <main className="flex-1 flex items-center justify-center p-4">
        <Suspense fallback={<div className="ic-card p-6 w-full max-w-md">Loading…</div>}>
          <ChangePasswordGate />
        </Suspense>
      </main>
    </div>
  );
}
