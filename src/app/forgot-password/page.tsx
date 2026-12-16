"use client";

import { useState } from "react";
import Link from "next/link";
import { ThemeToggle } from "@/components/ThemeToggle";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setMessage("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to request reset link.");
        return;
      }
      setMessage(data.message);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header className="flex justify-end p-4">
        <ThemeToggle />
      </header>
      <main className="flex-1 flex items-center justify-center p-4">
        <div className="ic-card w-full max-w-md p-6 sm:p-8 space-y-5">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold">Reset your password</h1>
            <p className="text-sm ic-muted">
              Enter your work email and we will send a single-use reset link.
            </p>
          </div>

          {message ? (
            <div
              role="status"
              className="rounded-lg border border-[var(--border-default)] ic-subtle p-3 text-sm"
              data-testid="forgot-status"
            >
              {message}
            </div>
          ) : null}

          {error ? (
            <div
              role="alert"
              className="rounded-lg border border-[var(--danger)] p-3 text-sm text-[var(--danger)]"
            >
              {error}
            </div>
          ) : null}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="reset-email" className="text-sm font-semibold">
                Work email <span aria-hidden="true">*</span>
              </label>
              <input
                id="reset-email"
                name="email"
                type="email"
                required
                autoComplete="username"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="ic-input"
                data-testid="forgot-email"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="ic-btn ic-btn-primary w-full"
              data-testid="forgot-submit"
            >
              {loading ? "Sending link…" : "Send reset link"}
            </button>
          </form>

          <div className="text-center">
            <Link href="/login" className="text-sm underline ic-muted">
              Back to sign in
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
