"use client";

import { useEffect } from "react";
import Link from "next/link";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(
      JSON.stringify({
        level: "error",
        timestamp: new Date().toISOString(),
        event: "CLIENT_ROUTE_ERROR",
        message: error.message,
        digest: error.digest ?? null,
      }),
    );
  }, [error]);

  return (
    <main className="mx-auto max-w-lg px-4 py-16 text-center space-y-4">
      <h1 className="text-2xl font-bold">Something went wrong</h1>
      <p className="text-sm ic-muted">
        An unexpected error occurred while rendering this page. Please retry or return home.
      </p>
      <div className="flex flex-wrap justify-center gap-3">
        <button type="button" onClick={() => reset()} className="ic-btn ic-btn-primary text-sm">
          Try again
        </button>
        <Link href="/login" className="ic-btn ic-btn-secondary text-sm">
          Go to sign in
        </Link>
      </div>
    </main>
  );
}
