export function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 16) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("SESSION_SECRET must be configured with at least 16 characters.");
    }
    return "inbox-craft-dev-fallback-secret-change-me";
  }
  return secret;
}

export function getAppUrl(): string {
  return (process.env.APP_URL || "http://localhost:3000").replace(/\/+$/, "");
}

export function getInactivityTimeoutMs(): number {
  const minutes = Number(process.env.INACTIVITY_TIMEOUT_MINUTES || "30");
  const safeMinutes = Number.isFinite(minutes) && minutes > 0 ? minutes : 30;
  return safeMinutes * 60 * 1000;
}

export function isDevMailboxEnabled(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.ENABLE_DEV_MAILBOX === "true";
}
