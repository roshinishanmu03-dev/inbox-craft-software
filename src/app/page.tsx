import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentSession, roleHomePath } from "@/lib/auth";

async function RootRedirector(): Promise<React.ReactNode> {
  const auth = await getCurrentSession();
  if (!auth) {
    redirect("/login");
  }
  if (auth.user.mustChangePassword) {
    redirect("/change-password");
  }
  redirect(roleHomePath(auth.user.role));
  return null;
}

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen flex items-center justify-center p-6">
          <p className="ic-muted text-sm">Loading Inbox Craft…</p>
        </main>
      }
    >
      <RootRedirector />
    </Suspense>
  );
}
