"use client";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body className="p-8 font-sans">
        <div className="mx-auto max-w-md space-y-4 rounded-lg border p-6 text-center">
          <h1 className="text-xl font-bold">Inbox Craft encountered a fatal error</h1>
          <p className="text-sm opacity-80">{error.message || "Unexpected application failure."}</p>
          <button
            type="button"
            onClick={() => reset()}
            className="px-4 py-2 rounded bg-black text-white text-sm"
          >
            Reload application
          </button>
        </div>
      </body>
    </html>
  );
}
