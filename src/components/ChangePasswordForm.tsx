"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { PasswordInput } from "@/components/PasswordInput";

export function ChangePasswordForm({ userName }: { userName: string }) {
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");

    const fd = new FormData(e.currentTarget);
    const curPw = String(fd.get("currentPassword") ?? currentPassword);
    const nextPw = String(fd.get("newPassword") ?? newPassword);
    const confirmPw = String(fd.get("confirmPassword") ?? confirmPassword);

    if (nextPw !== confirmPw) {
      setError("New passwords do not match.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: curPw, newPassword: nextPw }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to update password.");
        return;
      }
      router.replace(data.redirectTo || "/");
    } catch {
      setError("Network error while changing password.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="ic-card w-full max-w-md p-6 sm:p-8 space-y-5">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">Password change required</h1>
        <p className="text-sm ic-muted">
          Welcome, {userName}. Set a new permanent password before continuing to your workspace.
        </p>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--danger)] p-3 text-sm text-[var(--danger)]"
          data-testid="change-password-error"
        >
          {error}
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4">
        <PasswordInput
          id="current-password"
          name="currentPassword"
          label="Temporary / current password"
          value={currentPassword}
          onChange={setCurrentPassword}
          autoComplete="current-password"
          testId="current-password"
        />

        <PasswordInput
          id="new-password"
          name="newPassword"
          label="New password"
          value={newPassword}
          onChange={setNewPassword}
          autoComplete="new-password"
          minLength={10}
          helperText="Minimum 10 characters."
          testId="new-password"
        />

        <PasswordInput
          id="confirm-password"
          name="confirmPassword"
          label="Confirm new password"
          value={confirmPassword}
          onChange={setConfirmPassword}
          autoComplete="new-password"
          minLength={10}
          testId="confirm-password"
        />

        <button
          type="submit"
          disabled={loading}
          className="ic-btn ic-btn-primary w-full"
          data-testid="change-password-submit"
        >
          {loading ? "Saving…" : "Save password & continue"}
        </button>
      </form>
    </div>
  );
}
