"use client";

import { useState } from "react";

export function UnsubscribeClient({
  token,
  email,
  companyName,
  alreadySuppressed,
}: {
  token: string;
  email: string;
  companyName: string;
  alreadySuppressed: boolean;
}) {
  const [done, setDone] = useState(alreadySuppressed);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleConfirm() {
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/public/unsubscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to unsubscribe.");
        return;
      }
      setDone(true);
    } catch {
      setError("Network error while processing unsubscribe request.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="ic-card max-w-md w-full p-6 sm:p-8 space-y-4">
      <h1 className="text-2xl font-bold">Email Preferences</h1>
      {error ? (
        <div
          role="alert"
          className="rounded border border-[var(--danger)] p-3 text-sm text-[var(--danger)]"
        >
          {error}
        </div>
      ) : null}

      {done ? (
        <div className="space-y-2" data-testid="unsubscribe-confirmed">
          <p className="text-sm font-semibold text-[var(--success)]">You have been unsubscribed.</p>
          <p className="text-sm ic-muted">
            <span className="font-mono">{email}</span> will no longer receive external emails from{" "}
            <strong>{companyName}</strong>.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm ic-muted">
            Stop receiving external emails sent by <strong>{companyName}</strong> to{" "}
            <span className="font-mono font-semibold">{email}</span>?
          </p>
          <button
            type="button"
            disabled={loading}
            onClick={handleConfirm}
            className="ic-btn ic-btn-primary w-full"
            data-testid="confirm-unsubscribe-btn"
          >
            {loading ? "Unsubscribing…" : "Confirm Unsubscribe"}
          </button>
        </div>
      )}
    </div>
  );
}
