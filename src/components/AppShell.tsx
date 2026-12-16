"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ThemeToggle } from "@/components/ThemeToggle";
import { SessionMonitor } from "@/components/SessionMonitor";

interface NotificationItem {
  id: string;
  title: string;
  detail: string;
  href: string;
  count?: number;
}

interface AppShellProps {
  userName: string;
  userEmail: string;
  userRole: string;
  companyName: string | null;
  homeHref: string;
  children: React.ReactNode;
}

export function AppShell({
  userName,
  userEmail,
  userRole,
  companyName,
  homeHref,
  children,
}: AppShellProps) {
  const [signingOut, setSigningOut] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationItems, setNotificationItems] = useState<NotificationItem[]>([]);
  const [notificationCount, setNotificationCount] = useState(0);
  const [unreadCrCount, setUnreadCrCount] = useState(0);
  const notificationsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;

    async function refreshNotifications() {
      try {
        const [notificationsRes, changeRequestsRes] = await Promise.all([
          fetch("/api/notifications", { cache: "no-store" }),
          userRole === "ROOT_ADMIN"
            ? Promise.resolve(null)
            : fetch("/api/change-requests?summary=1", { cache: "no-store" }),
        ]);
        const res = notificationsRes;
        const data = res.ok ? await res.json() : null;
        if (!cancelled && data) {
          setNotificationItems(Array.isArray(data.items) ? data.items : []);
          setNotificationCount(typeof data.count === "number" ? data.count : 0);
        }
        if (!cancelled && changeRequestsRes) {
          const changeRequestData = changeRequestsRes.ok ? await changeRequestsRes.json() : null;
          setUnreadCrCount(
            typeof changeRequestData?.unreadCount === "number" ? changeRequestData.unreadCount : 0,
          );
        }
      } catch {
        // Keep the last notification state during transient network failures.
      }
    }

    void refreshNotifications();
    const interval = window.setInterval(refreshNotifications, 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [userRole]);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (notificationsRef.current && !notificationsRef.current.contains(event.target as Node)) {
        setNotificationsOpen(false);
      }
    }

    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  async function handleLogout() {
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.assign("/login?reason=signed_out");
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <SessionMonitor />
      <header className="border-b border-[var(--border-default)] bg-[var(--bg-card)]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href={homeHref}
              className="flex items-center gap-2 font-bold text-lg tracking-tight"
            >
              <span
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--brand)] text-[var(--brand-fg)] text-sm font-bold"
                aria-hidden="true"
              >
                IC
              </span>
              <span>Inbox Craft</span>
            </Link>

            <span className="rounded-full px-2.5 py-0.5 text-xs font-semibold ic-subtle border border-[var(--border-default)]">
              {companyName ? companyName : "Platform Root"}
            </span>

            <span
              className="border-l-2 border-[var(--accent)] pl-2.5 py-0.5 text-xs font-bold text-[var(--fg-muted)]"
              data-testid="current-role-badge"
            >
              {userRole}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="text-right hidden sm:block">
              <p className="text-sm font-medium leading-tight">{userName}</p>
              <p className="text-xs ic-muted leading-tight">{userEmail}</p>
            </div>
            <div ref={notificationsRef} className="relative">
              <button
                type="button"
                onClick={() => setNotificationsOpen((open) => !open)}
                className="ic-btn-sm ic-btn-secondary relative"
                aria-expanded={notificationsOpen}
                aria-haspopup="menu"
                aria-label="Notifications"
                data-testid="notifications-button"
              >
                <span aria-hidden="true">🔔</span>
                {notificationCount > 0 ? (
                  <span
                    className="absolute -right-1 -top-1 inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-bold bg-[var(--brand)] text-[var(--brand-fg)]"
                    data-testid="notification-count"
                  >
                    {notificationCount > 99 ? "99+" : notificationCount}
                  </span>
                ) : null}
              </button>

              {notificationsOpen ? (
                <div
                  role="menu"
                  className="absolute right-0 z-50 mt-2 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] shadow-xl"
                  data-testid="notifications-menu"
                >
                  <div className="border-b border-[var(--border-default)] px-4 py-3">
                    <p className="font-bold">Notifications</p>
                    <p className="text-xs ic-muted">
                      {notificationCount > 0
                        ? `${notificationCount} item${notificationCount === 1 ? "" : "s"} need attention`
                        : "You are all caught up"}
                    </p>
                  </div>
                  {notificationItems.length > 0 ? (
                    <div className="max-h-80 overflow-y-auto p-1.5">
                      {notificationItems.map((item) => (
                        <Link
                          key={item.id}
                          href={item.href}
                          role="menuitem"
                          onClick={() => setNotificationsOpen(false)}
                          className="block rounded-lg px-3 py-3 hover:bg-[var(--bg-subtle)]"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <p className="text-sm font-semibold">{item.title}</p>
                            {item.count && item.count > 0 ? (
                              <span className="inline-flex min-w-6 justify-center rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-xs font-bold text-[#171c2c]">
                                {item.count}
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-1 text-xs ic-muted">{item.detail}</p>
                        </Link>
                      ))}
                    </div>
                  ) : (
                    <p className="px-4 py-8 text-center text-sm ic-muted">No pending requests.</p>
                  )}
                </div>
              ) : null}
            </div>
            {userRole !== "ROOT_ADMIN" ? (
              <Link
                href="/change-requests"
                className="ic-btn-sm ic-btn-secondary text-xs flex items-center gap-1.5"
                data-testid="nav-change-requests"
              >
                <span>Change requests</span>
                {unreadCrCount > 0 ? (
                  <span
                    className="inline-flex items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-bold bg-[var(--warning)] text-black"
                    data-testid="change-request-badge"
                  >
                    {unreadCrCount}
                  </span>
                ) : null}
              </Link>
            ) : null}
            <ThemeToggle />
            <button
              type="button"
              onClick={handleLogout}
              disabled={signingOut}
              className="ic-btn-sm ic-btn-secondary text-sm"
              data-testid="logout-button"
            >
              {signingOut ? "Signing out…" : "Sign out"}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:py-8">{children}</main>
    </div>
  );
}
