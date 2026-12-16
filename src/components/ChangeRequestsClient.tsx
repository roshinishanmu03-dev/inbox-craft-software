"use client";

import { useState } from "react";
import Link from "next/link";
import { formatDateTime } from "@/lib/format";

export interface UserChangeRequestItem {
  id: string;
  title: string;
  details: string;
  status: "NEW" | "IN_PROGRESS" | "DONE" | "DECLINED";
  rootNote: string | null;
  rootQuestion: string | null;
  requesterReply: string | null;
  seenByRequester: boolean;
  updatedByRootAt: string | null;
  requesterRepliedAt: string | null;
  createdAt: string;
  updatedAt: string;
  requestedBy: { id: string; name: string; email: string; role: string };
}

export function ChangeRequestsClient({
  companyName,
  currentUserId,
  homeHref,
  initialRequests,
}: {
  companyName: string;
  currentUserId: string;
  homeHref: string;
  initialRequests: UserChangeRequestItem[];
}) {
  const [requests, setRequests] = useState<UserChangeRequestItem[]>(initialRequests);
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/change-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, details }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to submit change request.");
        return;
      }
      setRequests((prev) => [data.request, ...prev]);
      setTitle("");
      setDetails("");
      setNotice("Change request sent to platform administrator (Roshini Shanmugam).");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleMarkSeen(requestId: string) {
    setBusyId(requestId);
    try {
      const res = await fetch(`/api/change-requests/${requestId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "MARK_SEEN" }),
      });
      const data = await res.json();
      if (res.ok && data.request) {
        setRequests((prev) => prev.map((r) => (r.id === requestId ? data.request : r)));
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleReplyQuestion(requestId: string) {
    const reply = (replyDrafts[requestId] || "").trim();
    if (!reply) {
      setError("Please write a reply before sending.");
      return;
    }
    setError("");
    setNotice("");
    setBusyId(requestId);
    try {
      const res = await fetch(`/api/change-requests/${requestId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "REPLY_QUESTION", reply }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to send reply.");
        return;
      }
      setRequests((prev) => prev.map((r) => (r.id === requestId ? data.request : r)));
      setReplyDrafts((prev) => ({ ...prev, [requestId]: "" }));
      setNotice("Your reply was recorded for the platform administrator.");
    } finally {
      setBusyId(null);
    }
  }

  const unreadUpdates = requests.filter(
    (r) => r.requestedBy.id === currentUserId && !r.seenByRequester,
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{companyName} — Change Requests</h1>
          <p className="text-sm ic-muted">
            Request plan upgrades, domain settings, or platform features from Roshini Shanmugam.
          </p>
        </div>
        <Link href={homeHref} className="ic-btn-sm ic-btn-secondary text-xs">
          Back to workspace
        </Link>
      </div>

      {unreadUpdates.length > 0 ? (
        <div
          role="status"
          className="rounded-lg border border-[var(--warning)] ic-card p-4 text-sm space-y-1"
          data-testid="change-request-notification-banner"
        >
          <p className="font-bold">
            You have {unreadUpdates.length} new update(s) from Platform Root Admin
          </p>
          <p className="text-xs ic-muted">
            Review the status, admin note, or question below and acknowledge when read.
          </p>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--danger)] p-3 text-sm text-[var(--danger)]"
          data-testid="cr-error"
        >
          {error}
        </div>
      ) : null}

      {notice ? (
        <div
          role="status"
          className="rounded-lg border border-[var(--border-default)] ic-subtle p-3 text-sm"
          data-testid="cr-notice"
        >
          {notice}
        </div>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form
          onSubmit={handleSubmit}
          className="ic-card p-5 space-y-3 h-fit"
          data-testid="create-change-request-form"
        >
          <h2 className="text-lg font-bold">New change request</h2>
          <div className="flex flex-col gap-1">
            <label htmlFor="cr-title" className="text-sm font-semibold">
              Title <span aria-hidden="true">*</span>
            </label>
            <input
              id="cr-title"
              type="text"
              required
              minLength={3}
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Increase monthly limit or enable custom DKIM"
              className="ic-input text-sm"
              data-testid="cr-title-input"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="cr-details" className="text-sm font-semibold">
              Details <span aria-hidden="true">*</span>
            </label>
            <textarea
              id="cr-details"
              required
              minLength={5}
              rows={4}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder="Explain what your company needs…"
              className="ic-input text-sm"
              data-testid="cr-details-input"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="ic-btn ic-btn-primary w-full"
            data-testid="cr-submit-btn"
          >
            {submitting ? "Submitting…" : "Send to Root Admin"}
          </button>
        </form>

        <section className="lg:col-span-2 space-y-3" aria-label="Submitted change requests">
          <h2 className="text-lg font-bold">Requests ({requests.length})</h2>
          {requests.length === 0 ? (
            <div className="ic-card p-6 text-center text-sm ic-muted">
              No change requests submitted yet.
            </div>
          ) : (
            <ul className="space-y-3" data-testid="cr-list">
              {requests.map((r) => {
                const isOwn = r.requestedBy.id === currentUserId;
                return (
                  <li
                    key={r.id}
                    className={`ic-card p-4 space-y-2 ${
                      isOwn && !r.seenByRequester ? "border-[var(--warning)]" : ""
                    }`}
                    data-testid={`cr-item-${r.id}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-bold text-base">{r.title}</p>
                        <p className="text-xs ic-muted">
                          By {r.requestedBy.name} ({r.requestedBy.role}) ·{" "}
                          {formatDateTime(r.createdAt)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {isOwn && !r.seenByRequester ? (
                          <span
                            className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[var(--warning)] text-black"
                            data-testid={`cr-unread-${r.id}`}
                          >
                            Updated
                          </span>
                        ) : null}
                        <span
                          className="text-xs font-semibold px-2.5 py-0.5 rounded-full border border-[var(--border-default)] ic-subtle"
                          data-testid={`cr-status-${r.id}`}
                        >
                          {r.status}
                        </span>
                      </div>
                    </div>

                    <p className="text-sm whitespace-pre-wrap">{r.details}</p>

                    {r.rootNote ? (
                      <div
                        className="rounded border border-[var(--border-default)] ic-subtle p-2.5 text-xs space-y-0.5"
                        data-testid={`cr-root-note-${r.id}`}
                      >
                        <p className="font-semibold">Root Admin note:</p>
                        <p>{r.rootNote}</p>
                      </div>
                    ) : null}

                    {r.rootQuestion ? (
                      <div
                        className="rounded border border-[var(--warning)] ic-subtle p-2.5 text-xs space-y-2"
                        data-testid={`cr-root-question-${r.id}`}
                      >
                        <p className="font-semibold">Question from Roshini Shanmugam:</p>
                        <p>{r.rootQuestion}</p>
                        {r.requesterReply ? (
                          <p className="pt-1 border-t border-[var(--border-default)]">
                            <span className="font-semibold">Your reply:</span> {r.requesterReply}
                          </p>
                        ) : isOwn ? (
                          <div className="flex flex-wrap gap-2 pt-1">
                            <input
                              type="text"
                              value={replyDrafts[r.id] || ""}
                              onChange={(e) =>
                                setReplyDrafts((prev) => ({ ...prev, [r.id]: e.target.value }))
                              }
                              placeholder="Write your reply…"
                              aria-label="Reply to root admin question"
                              className="ic-input flex-1 min-w-[200px] text-xs"
                              data-testid={`cr-reply-input-${r.id}`}
                            />
                            <button
                              type="button"
                              disabled={busyId === r.id}
                              onClick={() => void handleReplyQuestion(r.id)}
                              className="ic-btn-sm ic-btn-primary text-xs"
                              data-testid={`cr-reply-btn-${r.id}`}
                            >
                              Send reply
                            </button>
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {isOwn && !r.seenByRequester ? (
                      <div>
                        <button
                          type="button"
                          disabled={busyId === r.id}
                          onClick={() => void handleMarkSeen(r.id)}
                          className="ic-btn-sm ic-btn-secondary text-xs"
                          data-testid={`cr-mark-seen-${r.id}`}
                        >
                          Mark notification read
                        </button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
