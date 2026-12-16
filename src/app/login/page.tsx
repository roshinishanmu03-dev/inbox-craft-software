import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentSession, roleHomePath } from "@/lib/auth";
import { LoginFlow } from "@/components/LoginFlow";
import { ThemeToggle } from "@/components/ThemeToggle";

async function LoginGate({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const auth = await getCurrentSession();
  if (auth) {
    if (auth.user.mustChangePassword) {
      redirect("/change-password");
    }
    redirect(roleHomePath(auth.user.role));
  }

  const params = await searchParams;
  return <LoginFlow reason={params.reason} />;
}

export default function LoginPage(props: { searchParams: Promise<{ reason?: string }> }) {
  return (
    <div className="min-h-screen flex flex-col">
      <header className="flex justify-between items-center px-4 py-4 sm:px-8">
        <div className="flex items-center gap-2.5" aria-label="Inbox Craft">
          <span
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--brand)] text-[var(--brand-fg)] text-sm font-bold"
            aria-hidden="true"
          >
            IC
          </span>
          <span className="font-bold text-lg">Inbox Craft</span>
        </div>
        <ThemeToggle />
      </header>
      <main className="login-stage flex-1 flex items-center justify-center p-4 sm:p-8">
        <Suspense fallback={<div className="ic-card p-6 w-full max-w-md">Loading sign-in…</div>}>
          <LoginGate searchParams={props.searchParams} />
        </Suspense>
      </main>
    </div>
  );
}
