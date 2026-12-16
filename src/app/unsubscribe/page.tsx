import { Suspense } from "react";
import { prisma } from "@/lib/prisma";
import { verifyUnsubscribeToken } from "@/lib/unsubscribe";
import { UnsubscribeClient } from "@/components/UnsubscribeClient";
import { ThemeToggle } from "@/components/ThemeToggle";

async function UnsubscribeContent({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const params = await searchParams;
  const token = params.token || "";
  const verified = verifyUnsubscribeToken(token);

  if (!verified) {
    return (
      <div className="ic-card max-w-md w-full p-6 space-y-2 text-center">
        <h1 className="text-xl font-bold">Invalid unsubscribe link</h1>
        <p className="text-sm ic-muted">
          This unsubscribe link is invalid or corrupted. Please use the link from your email.
        </p>
      </div>
    );
  }

  const company = await prisma.company.findUnique({
    where: { id: verified.companyId },
    select: { id: true, name: true },
  });

  if (!company) {
    return (
      <div className="ic-card max-w-md w-full p-6 space-y-2 text-center">
        <h1 className="text-xl font-bold">Organization not found</h1>
      </div>
    );
  }

  const existing = await prisma.suppressionEntry.findUnique({
    where: {
      companyId_email: {
        companyId: company.id,
        email: verified.email,
      },
    },
  });

  return (
    <UnsubscribeClient
      token={token}
      email={verified.email}
      companyName={company.name}
      alreadySuppressed={Boolean(existing)}
    />
  );
}

export default function UnsubscribePage(props: { searchParams: Promise<{ token?: string }> }) {
  return (
    <div className="min-h-screen flex flex-col">
      <header className="flex justify-end p-4">
        <ThemeToggle />
      </header>
      <main className="flex-1 flex items-center justify-center p-4">
        <Suspense fallback={<div className="ic-card p-6">Loading preferences…</div>}>
          <UnsubscribeContent searchParams={props.searchParams} />
        </Suspense>
      </main>
    </div>
  );
}
