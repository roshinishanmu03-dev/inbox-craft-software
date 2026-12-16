import { Suspense } from "react";
import Link from "next/link";
import { getCurrentSession, roleHomePath } from "@/lib/auth";
import { ThemeToggle } from "@/components/ThemeToggle";

async function ForbiddenContent() {
  const auth = await getCurrentSession();
  const homeHref = auth ? roleHomePath(auth.user.role) : "/login";

  return (
    <div className="ic-card max-w-md w-full p-6 text-center space-y-4">
      <div className="flex justify-end">
        <ThemeToggle />
      </div>
      <h1 className="text-2xl font-bold">Access denied</h1>
      <p className="ic-muted text-sm">
        Your role ({auth?.user.role ?? "Unauthenticated"}) does not have permission to view this
        area.
      </p>
      <div className="pt-2">
        <Link href={homeHref} className="ic-btn ic-btn-primary w-full">
          Return to your workspace
        </Link>
      </div>
    </div>
  );
}

export default function ForbiddenPage() {
  return (
    <main className="min-h-screen flex items-center justify-center p-4">
      <Suspense fallback={<div className="ic-card p-6">Checking permissions…</div>}>
        <ForbiddenContent />
      </Suspense>
    </main>
  );
}
