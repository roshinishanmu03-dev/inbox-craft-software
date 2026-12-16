"use client";

import { useEffect, useState } from "react";
import { formatDateTime } from "@/lib/format";

interface AnnouncementItem {
  id: string;
  title: string;
  body: string;
  publishedAt: string | null;
  authorName: string;
  isRead: boolean;
  readAt: string | null;
}

export function CompanyAnnouncementsBanner() {
  const [items, setItems] = useState<AnnouncementItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/announcements", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.announcements) {
          setItems(data.announcements);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleMarkRead(id: string) {
    setBusyId(id);
    try {
      const res = await fetch(`/api/announcements/${id}/read`, { method: "POST" });
      if (res.ok) {
        const data = await res.json();
        setItems((prev) =>
          prev.map((a) => (a.id === id ? { ...a, isRead: true, readAt: data.readAt } : a)),
        );
      }
    } finally {
      setBusyId(null);
    }
  }

  if (!loaded || items.length === 0) return null;

  return (
    <section
      className="ic-card p-4 space-y-2 border-l-4 border-l-[var(--brand)]"
      aria-label="Company Announcements"
      data-testid="company-announcements-banner"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold">Company Announcements ({items.length})</h2>
        <span className="text-xs ic-muted">{items.filter((a) => !a.isRead).length} unread</span>
      </div>
      <ul className="space-y-2">
        {items.slice(0, 5).map((ann) => (
          <li
            key={ann.id}
            className="rounded border border-[var(--border-default)] p-3 flex flex-wrap items-start justify-between gap-3 text-xs"
            data-testid={`announcement-item-${ann.id}`}
          >
            <div className="space-y-1 max-w-3xl">
              <p className="font-bold text-sm">{ann.title}</p>
              <p className="whitespace-pre-wrap">{ann.body}</p>
              <p className="ic-muted">
                Posted by {ann.authorName}
                {ann.publishedAt ? ` · ${formatDateTime(ann.publishedAt)}` : ""}
              </p>
            </div>
            <div>
              {ann.isRead ? (
                <span
                  className="text-xs font-semibold text-[var(--success)]"
                  data-testid={`announcement-read-badge-${ann.id}`}
                >
                  Read
                </span>
              ) : (
                <button
                  type="button"
                  disabled={busyId === ann.id}
                  onClick={() => void handleMarkRead(ann.id)}
                  className="ic-btn-sm ic-btn-primary text-xs"
                  data-testid={`announcement-mark-read-${ann.id}`}
                >
                  {busyId === ann.id ? "Marking…" : "Mark as read"}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
