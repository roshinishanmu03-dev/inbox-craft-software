"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { formatDateTime } from "@/lib/format";

type ClassificationLabel = "ACCEPTED" | "REJECTED" | "NEEDS_FOLLOW_UP";

interface ReplyItem {
  id: string;
  senderEmail: string;
  senderName: string | null;
  toAddress: string;
  subject: string;
  body: string;
  classification: ClassificationLabel;
  aiClassification: ClassificationLabel | null;
  classificationReason: string;
  classificationSource: string;
  isAngry: boolean;
  overriddenBy: { id: string; name: string; role: string } | null;
  overriddenAt: string | null;
  overrideReason: string | null;
  receivedAt: string;
  recipientImportant: boolean;
}

interface RecipientItem {
  id: string;
  email: string;
  name: string | null;
  company: string | null;
  deliveryStatus: string;
  notSentReason: string | null;
  isImportant: boolean;
  hasReplied: boolean;
  lastRepliedAt: string | null;
  replyOutcome: string;
}

interface MailDetailProps {
  initialMail: {
    id: string;
    scope: string;
    type: string;
    subject: string;
    body: string;
    status: string;
    notSentReason: string | null;
    replyToAddress: string;
    recipientCount: number;
    createdAt: string;
    updatedAt: string;
    sentAt: string | null;
    author: { id: string; name: string; email: string; role: string };
    versions: Array<{
      id: string;
      versionNumber: number;
      subject: string;
      body: string;
      createdAt: string;
      editedBy: { name: string; role: string };
    }>;
    notes: Array<{
      id: string;
      text: string;
      toRole: string;
      createdAt: string;
      author: { name: string; role: string };
    }>;
    recipients: RecipientItem[];
    replies: ReplyItem[];
    managerAlerts: Array<{
      id: string;
      alertType: string;
      message: string;
      isRead: boolean;
      createdAt: string;
    }>;
  };
  homeHref: string;
  userRole: string;
  canSimulateReply: boolean;
}

function labelBadgeClass(label: ClassificationLabel): string {
  switch (label) {
    case "ACCEPTED":
      return "border-[var(--success)] text-[var(--success)]";
    case "REJECTED":
      return "border-[var(--danger)] text-[var(--danger)]";
    case "NEEDS_FOLLOW_UP":
      return "border-[var(--warning)] text-[var(--warning)]";
  }
}

export function MailDetailClient({
  initialMail,
  homeHref,
  userRole,
  canSimulateReply,
}: MailDetailProps) {
  const [mail, setMail] = useState(initialMail);
  const [overrideLabels, setOverrideLabels] = useState<Record<string, ClassificationLabel>>(() => {
    const initial: Record<string, ClassificationLabel> = {};
    for (const rp of initialMail.replies) {
      initial[rp.id] = rp.classification;
    }
    return initial;
  });
  const [overrideReasons, setOverrideReasons] = useState<Record<string, string>>({});
  const [savingReplyId, setSavingReplyId] = useState<string | null>(null);
  const [togglingRecipientId, setTogglingRecipientId] = useState<string | null>(null);

  // Test reply simulator state
  const [simFromEmail, setSimFromEmail] = useState(initialMail.recipients[0]?.email ?? "");
  const [simFromName, setSimFromName] = useState(initialMail.recipients[0]?.name ?? "");
  const [simSubject, setSimSubject] = useState(`Re: ${initialMail.subject}`);
  const [simBody, setSimBody] = useState("");
  const [sendingTestReply, setSendingTestReply] = useState(false);

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (mail.status !== "APPROVED" && mail.status !== "QUEUED") return;

    let cancelled = false;
    const interval = window.setInterval(async () => {
      try {
        const res = await fetch(`/api/mails/${mail.id}`, { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && data.mail) {
          setMail(data.mail);
        }
      } catch {
        // Keep the current send-state visible during transient polling failures.
      }
    }, 3000);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [mail.id, mail.status]);

  async function refreshMail() {
    const res = await fetch(`/api/mails/${mail.id}`);
    if (!res.ok) return;
    const data = await res.json();
    if (!data.mail) return;
    setMail(data.mail);
    const nextLabels: Record<string, ClassificationLabel> = {};
    for (const rp of data.mail.replies as ReplyItem[]) {
      nextLabels[rp.id] = rp.classification;
    }
    setOverrideLabels(nextLabels);
  }

  async function handleOverrideLabel(replyId: string) {
    const label = overrideLabels[replyId];
    if (!label) return;
    setError("");
    setNotice("");
    setSavingReplyId(replyId);
    try {
      const res = await fetch(`/api/mails/${mail.id}/replies/${replyId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          classification: label,
          overrideReason: overrideReasons[replyId] || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to update reply label.");
        return;
      }
      await refreshMail();
      setNotice(`Reply label updated to ${label}.`);
    } catch {
      setError("Network error while updating reply label.");
    } finally {
      setSavingReplyId(null);
    }
  }

  async function handleToggleImportant(recipientId: string, nextValue: boolean) {
    setError("");
    setNotice("");
    setTogglingRecipientId(recipientId);
    try {
      const res = await fetch(`/api/mails/${mail.id}/recipients/${recipientId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isImportant: nextValue }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to update customer importance.");
        return;
      }
      await refreshMail();
      setNotice(
        nextValue ? "Customer marked as important." : "Customer removed from important list.",
      );
    } catch {
      setError("Network error updating recipient.");
    } finally {
      setTogglingRecipientId(null);
    }
  }

  async function handleSimulateReply(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    setSendingTestReply(true);
    try {
      const res = await fetch(`/api/mails/${mail.id}/test-reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fromEmail: simFromEmail,
          fromName: simFromName || undefined,
          subject: simSubject || undefined,
          body: simBody,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to process test reply.");
        return;
      }
      setSimBody("");
      await refreshMail();
      setNotice(
        `Inbound reply recorded as ${data.reply.classification}${data.stoppedAutomations > 0 ? ` (${data.stoppedAutomations} follow-up automation stopped)` : ""}${data.alertCreated ? " · Manager alerted" : ""}.`,
      );
    } catch {
      setError("Network error simulating reply.");
    } finally {
      setSendingTestReply(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Link
            href={homeHref}
            className="text-xs font-semibold text-[var(--brand)] hover:underline"
          >
            &larr; Back to {userRole.toLowerCase()} workspace
          </Link>
          <h1 className="text-2xl font-bold tracking-tight" data-testid="mail-page-subject">
            {mail.subject}
          </h1>
          <p className="text-xs ic-muted">
            Author: {mail.author.name} ({mail.author.email}) · {mail.scope} · {mail.type} · Status:{" "}
            <strong data-testid="mail-page-status">{mail.status}</strong> · {mail.recipientCount}{" "}
            recipient(s)
          </p>
        </div>

        <button
          type="button"
          onClick={() => void refreshMail()}
          className="ic-btn-sm ic-btn-secondary text-xs"
          data-testid="mail-page-refresh"
        >
          Refresh
        </button>
      </div>

      {/* Per-mail Reply-To Address */}
      <div className="ic-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide ic-muted">
            Dedicated per-mail Reply-To address
          </p>
          <p className="text-sm font-mono font-semibold pt-0.5" data-testid="mail-reply-to-address">
            {mail.replyToAddress}
          </p>
        </div>
        <p className="text-xs ic-muted">
          Inbound replies to this address are matched to this mail and classified automatically.
        </p>
      </div>

      <div
        className="rounded-lg border border-[var(--border-default)] ic-card p-4"
        data-testid="mail-page-send-state"
        role="status"
      >
        {mail.status === "SENT" ? (
          <>
            <p className="text-sm font-bold text-[var(--success)]">Mail sent successfully</p>
            <p className="text-xs ic-muted">
              Sent to {mail.recipientCount} recipient(s). Use the delivery status below to confirm
              individual delivery.
            </p>
          </>
        ) : mail.status === "WAITING_MANAGER" ? (
          <>
            <p className="text-sm font-bold text-[var(--warning)]">Waiting for Manager approval</p>
            <p className="text-xs ic-muted">
              This mail is in the Manager queue and will be sent only after approval.
            </p>
          </>
        ) : mail.status === "WAITING_HR" ? (
          <>
            <p className="text-sm font-bold text-[var(--warning)]">Waiting for HR approval</p>
            <p className="text-xs ic-muted">
              This mail is routed to HR and will be sent only after HR approves it.
            </p>
          </>
        ) : mail.status === "APPROVED" || mail.status === "QUEUED" ? (
          <>
            <p className="text-sm font-bold text-[var(--brand)]">Approved — sending now</p>
            <p className="text-xs ic-muted">
              The mail was approved and is entering immediate delivery.
            </p>
          </>
        ) : mail.status === "REJECTED" ? (
          <>
            <p className="text-sm font-bold text-[var(--danger)]">Mail rejected</p>
            <p className="text-xs ic-muted">
              The approver rejected this mail. Review the note thread and submit a revised version.
            </p>
          </>
        ) : mail.status === "CHANGES_REQUESTED" ? (
          <>
            <p className="text-sm font-bold text-[var(--warning)]">Changes requested</p>
            <p className="text-xs ic-muted">
              An approver asked for changes. Update the mail, then submit it again.
            </p>
          </>
        ) : (
          <>
            <p className="text-sm font-bold">Draft saved</p>
            <p className="text-xs ic-muted">This mail has not been submitted for sending yet.</p>
          </>
        )}
      </div>

      {mail.notSentReason ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--danger)] p-3 text-sm font-medium text-[var(--danger)]"
          data-testid="mail-page-not-sent-reason"
        >
          Delivery notice: {mail.notSentReason}
        </div>
      ) : null}

      {mail.managerAlerts.length > 0 ? (
        <div
          className="rounded-lg border border-[var(--danger)] ic-card p-4 space-y-2"
          data-testid="mail-page-alerts"
        >
          <h2 className="text-sm font-bold text-[var(--danger)]">
            Manager alerts ({mail.managerAlerts.length})
          </h2>
          <ul className="space-y-1.5 text-xs">
            {mail.managerAlerts.map((alert) => (
              <li key={alert.id} className="rounded border border-[var(--border-default)] p-2">
                <span className="font-bold">{alert.alertType}:</span> {alert.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--danger)] p-3 text-sm font-medium text-[var(--danger)]"
          data-testid="mail-page-error"
        >
          {error}
        </div>
      ) : null}

      {notice ? (
        <div
          role="status"
          className="rounded-lg border border-[var(--border-default)] ic-subtle p-3 text-sm"
          data-testid="mail-page-notice"
        >
          {notice}
        </div>
      ) : null}

      {/* Reply Thread */}
      <section className="ic-card p-5 space-y-4" data-testid="reply-thread-section">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-bold">Reply thread ({mail.replies.length})</h2>
        </div>

        {mail.replies.length === 0 ? (
          <p className="text-sm ic-muted" data-testid="no-replies-message">
            No inbound replies have arrived for this mail yet.
          </p>
        ) : (
          <ul className="space-y-4" data-testid="reply-thread-list">
            {mail.replies.map((rp) => (
              <li
                key={rp.id}
                className="rounded-lg border border-[var(--border-default)] p-4 space-y-3"
                data-testid={`reply-card-${rp.id}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold">
                      {rp.senderName ? `${rp.senderName} <${rp.senderEmail}>` : rp.senderEmail}
                      {rp.recipientImportant ? (
                        <span className="ml-2 text-[11px] font-bold px-2 py-0.5 rounded border border-[var(--warning)] text-[var(--warning)]">
                          IMPORTANT CUSTOMER
                        </span>
                      ) : null}
                      {rp.isAngry ? (
                        <span
                          className="ml-2 text-[11px] font-bold px-2 py-0.5 rounded border border-[var(--danger)] text-[var(--danger)]"
                          data-testid={`reply-angry-badge-${rp.id}`}
                        >
                          ANGRY TONE
                        </span>
                      ) : null}
                    </p>
                    <p className="text-xs ic-muted">
                      Subject: {rp.subject} · Received {formatDateTime(rp.receivedAt)}
                    </p>
                  </div>

                  <span
                    className={`text-xs font-bold px-2.5 py-1 rounded-full border ${labelBadgeClass(rp.classification)}`}
                    data-testid={`reply-label-${rp.id}`}
                  >
                    {rp.classification}
                  </span>
                </div>

                <div className="rounded border border-[var(--border-default)] ic-subtle p-3 text-sm whitespace-pre-wrap">
                  {rp.body}
                </div>

                <div className="text-xs space-y-1">
                  <p>
                    <strong>Classification reason:</strong>{" "}
                    <span data-testid={`reply-reason-${rp.id}`}>{rp.classificationReason}</span>{" "}
                    <span className="ic-muted">({rp.classificationSource})</span>
                  </p>
                  {rp.overriddenBy ? (
                    <p className="ic-muted" data-testid={`reply-override-meta-${rp.id}`}>
                      Overridden by {rp.overriddenBy.name} ({rp.overriddenBy.role})
                      {rp.overrideReason ? ` — "${rp.overrideReason}"` : ""}
                    </p>
                  ) : null}
                </div>

                {/* Override Label Controls (author, manager, HR) */}
                <div className="border-t border-[var(--border-default)] pt-3 flex flex-wrap items-center gap-2">
                  <label htmlFor={`override-select-${rp.id}`} className="text-xs font-semibold">
                    Override label:
                  </label>
                  <select
                    id={`override-select-${rp.id}`}
                    value={overrideLabels[rp.id] ?? rp.classification}
                    onChange={(e) =>
                      setOverrideLabels((prev) => ({
                        ...prev,
                        [rp.id]: e.target.value as ClassificationLabel,
                      }))
                    }
                    className="ic-input w-auto min-h-[36px] py-1 text-xs"
                    data-testid={`reply-override-select-${rp.id}`}
                  >
                    <option value="ACCEPTED">ACCEPTED</option>
                    <option value="REJECTED">REJECTED</option>
                    <option value="NEEDS_FOLLOW_UP">NEEDS_FOLLOW_UP</option>
                  </select>
                  <input
                    type="text"
                    placeholder="Optional override note"
                    aria-label="Override note"
                    value={overrideReasons[rp.id] ?? ""}
                    onChange={(e) =>
                      setOverrideReasons((prev) => ({ ...prev, [rp.id]: e.target.value }))
                    }
                    className="ic-input w-56 min-h-[36px] py-1 text-xs"
                    data-testid={`reply-override-note-${rp.id}`}
                  />
                  <button
                    type="button"
                    disabled={savingReplyId === rp.id}
                    onClick={() => void handleOverrideLabel(rp.id)}
                    className="ic-btn-sm ic-btn-secondary text-xs"
                    data-testid={`reply-override-save-${rp.id}`}
                  >
                    {savingReplyId === rp.id ? "Saving…" : "Update label"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {canSimulateReply ? (
          <form
            onSubmit={handleSimulateReply}
            className="border-t border-[var(--border-default)] pt-4 space-y-3"
            data-testid="simulate-reply-form"
          >
            <h3 className="text-sm font-bold">Test inbound reply (matched via Reply-To address)</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="email"
                required
                placeholder="Customer email *"
                aria-label="Test reply sender email"
                value={simFromEmail}
                onChange={(e) => setSimFromEmail(e.target.value)}
                className="ic-input text-xs"
                data-testid="sim-reply-email"
              />
              <input
                type="text"
                placeholder="Customer name"
                aria-label="Test reply sender name"
                value={simFromName}
                onChange={(e) => setSimFromName(e.target.value)}
                className="ic-input text-xs"
                data-testid="sim-reply-name"
              />
              <input
                type="text"
                placeholder="Reply subject"
                aria-label="Test reply subject"
                value={simSubject}
                onChange={(e) => setSimSubject(e.target.value)}
                className="ic-input text-xs"
                data-testid="sim-reply-subject"
              />
            </div>
            <textarea
              required
              rows={3}
              placeholder="Write a test customer reply (e.g. Yes, we accept the terms / Please decline / Can you send pricing?)..."
              aria-label="Test reply body"
              value={simBody}
              onChange={(e) => setSimBody(e.target.value)}
              className="ic-input text-sm"
              data-testid="sim-reply-body"
            />
            <button
              type="submit"
              disabled={sendingTestReply}
              className="ic-btn-sm ic-btn-primary text-xs"
              data-testid="sim-reply-submit"
            >
              {sendingTestReply ? "Processing reply…" : "Simulate inbound reply"}
            </button>
          </form>
        ) : null}
      </section>

      {/* Mail body & Recipients */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="ic-card p-5 space-y-3">
          <h2 className="text-base font-bold">Original message</h2>
          <div className="rounded border border-[var(--border-default)] p-3 text-sm whitespace-pre-wrap">
            {mail.body}
          </div>
          {mail.notes.length > 0 ? (
            <div className="space-y-1.5 pt-2">
              <h3 className="text-xs font-bold uppercase tracking-wide ic-muted">
                Internal review notes
              </h3>
              <ul className="space-y-1.5 text-xs">
                {mail.notes.map((n) => (
                  <li
                    key={n.id}
                    className="rounded border border-[var(--border-default)] ic-subtle p-2"
                  >
                    <strong>
                      {n.author.name} ({n.author.role}) → {n.toRole}:
                    </strong>{" "}
                    {n.text}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        <div className="ic-card p-5 space-y-3">
          <h2 className="text-base font-bold">
            Recipients &amp; reply outcomes ({mail.recipients.length} shown of {mail.recipientCount}
            )
          </h2>
          {mail.recipients.length === 0 ? (
            <p className="text-xs ic-muted">No recipients recorded.</p>
          ) : (
            <ul
              className="space-y-2 max-h-96 overflow-auto text-xs"
              data-testid="mail-page-recipients"
            >
              {mail.recipients.map((r) => (
                <li
                  key={r.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--border-default)] p-2.5"
                >
                  <div>
                    <p className="font-mono font-semibold">{r.email}</p>
                    <p className="ic-muted">
                      {r.name || "—"} · {r.company || "—"}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded ic-subtle border border-[var(--border-default)] font-semibold">
                      {r.deliveryStatus}
                    </span>
                    <span
                      className="px-2 py-0.5 rounded border border-[var(--border-default)] font-semibold"
                      data-testid={`recipient-outcome-${r.id}`}
                    >
                      Reply: {r.replyOutcome}
                    </span>
                    <button
                      type="button"
                      disabled={togglingRecipientId === r.id}
                      onClick={() => void handleToggleImportant(r.id, !r.isImportant)}
                      className={`px-2 py-0.5 rounded border text-xs font-semibold cursor-pointer ${
                        r.isImportant
                          ? "border-[var(--warning)] text-[var(--warning)]"
                          : "border-[var(--border-default)] ic-muted"
                      }`}
                      data-testid={`toggle-important-${r.id}`}
                    >
                      {r.isImportant ? "Important ★" : "Mark important"}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
