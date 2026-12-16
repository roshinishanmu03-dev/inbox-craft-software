"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PasswordInput } from "@/components/PasswordInput";

type LoginStep = "CREDENTIALS" | "EMAIL_OTP" | "TOTP_SETUP" | "TOTP_VERIFY";

interface LoginFlowProps {
  reason?: string;
}

export function LoginFlow({ reason }: LoginFlowProps) {
  const router = useRouter();
  const [step, setStep] = useState<LoginStep>("CREDENTIALS");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [maskedEmail, setMaskedEmail] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [secretBase32, setSecretBase32] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [demoLoading, setDemoLoading] = useState("");
  const [resending, setResending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(() => {
    if (reason === "inactive") {
      return "You were signed out due to inactivity. Please sign in again.";
    }
    if (reason === "signed_out") {
      return "You have been signed out.";
    }
    if (reason === "reset") {
      return "Your password was reset. Sign in with your new password.";
    }
    return "";
  });

  async function handleDemoLogin(role: "hr" | "manager" | "employee") {
    setError("");
    setNotice("");
    setDemoLoading(role);
    try {
      const res = await fetch("/api/auth/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Demo sign-in failed.");
        return;
      }
      router.replace(data.redirectTo || "/");
      router.refresh();
    } catch {
      setError("Network error while starting demo sign-in.");
    } finally {
      setDemoLoading("");
    }
  }

  async function handleCredentialsSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setNotice("");
    const fd = new FormData(e.currentTarget);
    const emailVal = String(fd.get("email") ?? email);
    const passwordVal = String(fd.get("password") ?? password);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: emailVal, password: passwordVal }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Sign-in failed.");
        return;
      }
      setMaskedEmail(data.maskedEmail || emailVal);
      setOtpCode("");
      setStep("EMAIL_OTP");
      setNotice(`A 6-digit verification code was sent to ${data.maskedEmail || emailVal}.`);
    } catch {
      setError("Network error while signing in. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleOtpSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: otpCode.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Verification failed.");
        return;
      }
      if (data.step === "TOTP_SETUP") {
        setQrDataUrl(data.qrDataUrl);
        setSecretBase32(data.secretBase32);
        setRecoveryCodes(data.recoveryCodes || []);
        setTotpCode("");
        setStep("TOTP_SETUP");
        setNotice("Set up your authenticator app and save your recovery codes below.");
        return;
      }
      if (data.step === "TOTP_VERIFY") {
        setTotpCode("");
        setUseRecoveryCode(false);
        setStep("TOTP_VERIFY");
        setNotice("Enter the 6-digit code from your authenticator app.");
        return;
      }
      router.replace(data.redirectTo || "/");
      router.refresh();
    } catch {
      setError("Network error while verifying code.");
    } finally {
      setLoading(false);
    }
  }

  async function handleResendOtp() {
    setError("");
    setResending(true);
    try {
      const res = await fetch("/api/auth/resend-otp", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not resend code.");
        return;
      }
      setNotice(`A new 6-digit verification code was sent to ${maskedEmail}.`);
    } catch {
      setError("Network error while resending code.");
    } finally {
      setResending(false);
    }
  }

  async function handleTotpSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/verify-totp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: totpCode.trim(),
          useRecoveryCode: step === "TOTP_VERIFY" ? useRecoveryCode : false,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Authenticator verification failed.");
        return;
      }
      router.replace(data.redirectTo || "/root");
      router.refresh();
    } catch {
      setError("Network error while verifying authenticator code.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="ic-card w-full max-w-md p-6 sm:p-8 space-y-6">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <span
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--brand)] text-[var(--brand-fg)] font-bold"
            aria-hidden="true"
          >
            IC
          </span>
          <h1 className="text-2xl font-bold tracking-tight">Inbox Craft</h1>
        </div>
        <p className="text-sm ic-muted">
          {step === "CREDENTIALS" && "Sign in to your company mail workspace."}
          {step === "EMAIL_OTP" && "Step 2: Confirm the one-time code sent to your email."}
          {step === "TOTP_SETUP" && "Root Admin Security: Enroll your authenticator app."}
          {step === "TOTP_VERIFY" && "Root Admin Security: Authenticator verification."}
        </p>
      </div>

      {notice ? (
        <div
          role="status"
          className="rounded-lg border border-[var(--border-default)] ic-subtle p-3 text-sm"
        >
          {notice}
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--danger)] p-3 text-sm font-medium text-[var(--danger)]"
          data-testid="auth-error"
        >
          {error}
        </div>
      ) : null}

      {step === "CREDENTIALS" ? (
        <div className="space-y-4">
          <div className="space-y-2" data-testid="demo-login-options">
            <p className="text-sm font-semibold">Demo access</p>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ["hr", "HR"],
                  ["manager", "Manager"],
                  ["employee", "Employee"],
                ] as const
              ).map(([role, label]) => (
                <button
                  key={role}
                  type="button"
                  disabled={Boolean(demoLoading)}
                  onClick={() => handleDemoLogin(role)}
                  className="ic-btn ic-btn-primary px-2"
                  data-testid={`demo-login-${role}`}
                >
                  {demoLoading === role ? "Opening…" : label}
                </button>
              ))}
            </div>
            <p className="text-xs ic-muted text-center">
              No email or password required for the demo.
            </p>
          </div>

          <div className="flex items-center gap-3" aria-hidden="true">
            <div className="h-px flex-1 bg-[var(--border-default)]" />
            <span className="text-xs ic-muted">or use a real account</span>
            <div className="h-px flex-1 bg-[var(--border-default)]" />
          </div>

          <form onSubmit={handleCredentialsSubmit} className="space-y-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="email" className="text-sm font-semibold">
                Work email <span aria-hidden="true">*</span>
              </label>
              <input
                id="email"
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
                data-testid="login-email"
              />
            </div>

            <PasswordInput
              id="password"
              name="password"
              label="Password"
              value={password}
              onChange={setPassword}
              autoComplete="current-password"
              testId="login-password"
            />

            <div className="flex items-center justify-end">
              <Link
                href="/forgot-password"
                className="text-sm font-medium underline ic-muted hover:text-[var(--fg-primary)]"
              >
                Forgot password?
              </Link>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="ic-btn ic-btn-primary w-full"
              data-testid="login-submit"
            >
              {loading ? "Checking credentials…" : "Continue"}
            </button>

            <p className="text-xs ic-muted text-center pt-1">
              Accounts are provisioned by your company HR or platform administrator.
            </p>
          </form>
        </div>
      ) : null}

      {step === "EMAIL_OTP" ? (
        <form onSubmit={handleOtpSubmit} className="space-y-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="email-otp" className="text-sm font-semibold">
              6-digit email verification code <span aria-hidden="true">*</span>
            </label>
            <input
              id="email-otp"
              name="code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              required
              pattern="\d{6}"
              maxLength={6}
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value)}
              aria-describedby="otp-hint"
              className="ic-input font-mono tracking-widest"
              data-testid="otp-input"
            />
            <span id="otp-hint" className="text-xs ic-muted">
              Enter the 6-digit code sent to {maskedEmail}.
            </span>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="ic-btn ic-btn-primary w-full"
            data-testid="otp-submit"
          >
            {loading ? "Verifying…" : "Verify code"}
          </button>

          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={handleResendOtp}
              disabled={resending}
              className="ic-btn-sm ic-btn-secondary text-sm"
            >
              {resending ? "Sending…" : "Resend code"}
            </button>
            <button
              type="button"
              onClick={() => {
                setStep("CREDENTIALS");
                setError("");
                setNotice("");
              }}
              className="text-sm underline ic-muted"
            >
              Use another account
            </button>
          </div>
        </form>
      ) : null}

      {step === "TOTP_SETUP" ? (
        <form onSubmit={handleTotpSubmit} className="space-y-4">
          <div className="rounded-lg border border-[var(--border-default)] p-4 ic-subtle space-y-3">
            <p className="text-sm font-semibold">1. Scan QR code in your authenticator app</p>
            {qrDataUrl ? (
              <div className="flex justify-center bg-white p-3 rounded-lg w-fit mx-auto">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={qrDataUrl} alt="Authenticator QR code" width={180} height={180} />
              </div>
            ) : null}
            <p className="text-xs ic-muted">
              Manual key:{" "}
              <code className="font-mono break-all select-all" data-testid="totp-secret">
                {secretBase32}
              </code>
            </p>
          </div>

          <div className="rounded-lg border border-[var(--warning)] p-4 space-y-2">
            <p className="text-sm font-semibold">
              2. Save your one-time recovery codes (shown once)
            </p>
            <ul
              className="grid grid-cols-2 gap-1.5 font-mono text-xs"
              data-testid="recovery-codes-list"
            >
              {recoveryCodes.map((code) => (
                <li
                  key={code}
                  className="rounded px-2 py-1 ic-subtle border border-[var(--border-default)] text-center select-all"
                >
                  {code}
                </li>
              ))}
            </ul>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="totp-setup-code" className="text-sm font-semibold">
              3. Enter 6-digit code from app to confirm <span aria-hidden="true">*</span>
            </label>
            <input
              id="totp-setup-code"
              name="totpCode"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              required
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
              className="ic-input font-mono tracking-widest"
              data-testid="totp-input"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="ic-btn ic-btn-primary w-full"
            data-testid="totp-submit"
          >
            {loading ? "Confirming…" : "Activate & sign in"}
          </button>
        </form>
      ) : null}

      {step === "TOTP_VERIFY" ? (
        <form onSubmit={handleTotpSubmit} className="space-y-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="totp-verify-code" className="text-sm font-semibold">
              {useRecoveryCode ? "One-time recovery code" : "6-digit authenticator code"}{" "}
              <span aria-hidden="true">*</span>
            </label>
            <input
              id="totp-verify-code"
              name="totpCode"
              type="text"
              inputMode={useRecoveryCode ? "text" : "numeric"}
              autoComplete="one-time-code"
              autoCorrect="off"
              autoCapitalize="characters"
              spellCheck={false}
              required
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
              placeholder={useRecoveryCode ? "XXXX-XXXX" : "123456"}
              className="ic-input font-mono tracking-widest"
              data-testid="totp-input"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="ic-btn ic-btn-primary w-full"
            data-testid="totp-submit"
          >
            {loading ? "Verifying…" : "Sign in to Root Console"}
          </button>

          <button
            type="button"
            onClick={() => {
              setUseRecoveryCode((prev) => !prev);
              setTotpCode("");
              setError("");
            }}
            className="text-sm underline ic-muted w-full text-center"
            data-testid="toggle-recovery-code"
          >
            {useRecoveryCode
              ? "Use authenticator app code instead"
              : "Use a one-time recovery code"}
          </button>
        </form>
      ) : null}
    </div>
  );
}
