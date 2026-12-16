"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ThemeToggle } from "@/components/ThemeToggle";
import { PasswordInput } from "@/components/PasswordInput";

function ResetPasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token") || "";

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to reset password.");
        return;
      }
      router.replace("/login?reason=reset");
    } catch {
      setError("Network error while resetting password.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="ic-card w-full max-w-md p-6 sm:p-8 space-y-5">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">Choose a new password</h1>
        <p className="text-sm ic-muted">
          This reset link can be used once. Password must be at least 10 characters.
        </p>
      </div>

      {!token ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--danger)] p-3 text-sm text-[var(--danger)]"
        >
          Missing reset token. Please request a new password reset link.
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--danger)] p-3 text-sm text-[var(--danger)]"
          data-testid="reset-error"
        >
          {error}
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4">
        <PasswordInput
          id="new-password"
          name="newPassword"
          label="New password"
          value={newPassword}
          onChange={setNewPassword}
          autoComplete="new-password"
          minLength={10}
          helperText="Minimum 10 characters."
          testId="reset-new-password"
        />

        <PasswordInput
          id="confirm-password"
          name="confirmPassword"
          label="Confirm new password"
          value={confirmPassword}
          onChange={setConfirmPassword}
          autoComplete="new-password"
          minLength={10}
          testId="reset-confirm-password"
        />

        <button
          type="submit"
          disabled={loading || !token}
          className="ic-btn ic-btn-primary w-full"
          data-testid="reset-submit"
        >
          {loading ? "Resetting…" : "Update password"}
        </button>
      </form>

      <div className="text-center">
        <Link href="/login" className="text-sm underline ic-muted">
          Back to sign in
        </Link>
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="min-h-screen flex flex-col">
      <header className="flex justify-end p-4">
        <ThemeToggle />
      </header>
      <main className="flex-1 flex items-center justify-center p-4">
        <Suspense fallback={<div className="ic-card p-6 w-full max-w-md">Loading…</div>}>
          <ResetPasswordForm />
        </Suspense>
      </main>
    </div>
  );
}
