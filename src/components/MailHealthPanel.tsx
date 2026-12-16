"use client";

import { useState } from "react";
import { formatDateTime } from "@/lib/format";

export interface MailHealthData {
  companyName: string;
  domain: string;
  dkimSelector: string;
  dns: {
    domain: string;
    checkedAt: string;
    mxRecords: string[];
    spf: {
      status: "PASS" | "WARN" | "FAIL";
      record: string | null;
      details: string;
      fixSuggestion: string;
    };
    dkim: {
      status: "PASS" | "WARN" | "FAIL";
      selector: string;
      host: string;
      record: string | null;
      details: string;
      fixSuggestion: string;
    };
    dmarc: {
      status: "PASS" | "WARN" | "FAIL";
      host: string;
      record: string | null;
      policy: string | null;
      details: string;
      fixSuggestion: string;
    };
  };
  rates: {
    dispatched: number;
    bounced: number;
    complained: number;
    bounceRatePct: number;
    complaintRatePct: number;
    bounceWarning: boolean;
    complaintWarning: boolean;
    warningAbove3Pct: boolean;
  };
  suppressions: Array<{
    id: string;
    email: string;
    reason: string | null;
    createdAt: string;
  }>;
}

function dnsStatusBadgeClass(status: "PASS" | "WARN" | "FAIL"): string {
  if (status === "PASS") return "border-[var(--success)] text-[var(--success)]";
  if (status === "WARN") return "border-[var(--warning)] text-[var(--warning)]";
  return "border-[var(--danger)] text-[var(--danger)]";
}

export function MailHealthPanel({ initialHealth }: { initialHealth: MailHealthData }) {
  const [health, setHealth] = useState<MailHealthData>(initialHealth);
  const [domain, setDomain] = useState(initialHealth.domain);
  const [dkimSelector, setDkimSelector] = useState(initialHealth.dkimSelector || "resend");
  const [checkingDns, setCheckingDns] = useState(false);

  const [newSupEmail, setNewSupEmail] = useState("");
  const [newSupReason, setNewSupReason] = useState("MANUAL");
  const [addingSup, setAddingSup] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function handleSaveAndCheckDns(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    setCheckingDns(true);
    try {
      const res = await fetch("/api/hr/mail-health", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain, dkimSelector }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to update domain or run DNS check.");
        return;
      }
      setHealth(data.health);
      setNotice(`Live DNS check completed for ${data.health.dns.domain}.`);
    } finally {
      setCheckingDns(false);
    }
  }

  async function handleAddSuppression(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    setAddingSup(true);
    try {
      const res = await fetch("/api/hr/suppressions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: newSupEmail, reason: newSupReason }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to add suppressed email.");
        return;
      }
      setNewSupEmail("");
      setHealth((prev) => ({
        ...prev,
        suppressions: [
          data.entry,
          ...prev.suppressions.filter((s) => s.email !== data.entry.email),
        ],
      }));
      setNotice(`Added ${data.entry.email} to company suppression list.`);
    } finally {
      setAddingSup(false);
    }
  }

  async function handleRemoveSuppression(entryId: string, email: string) {
    setError("");
    setNotice("");
    const res = await fetch(`/api/hr/suppressions/${entryId}`, { method: "DELETE" });
    if (res.ok) {
      setHealth((prev) => ({
        ...prev,
        suppressions: prev.suppressions.filter((s) => s.id !== entryId),
      }));
      setNotice(`Removed ${email} from suppression list.`);
    }
  }

  return (
    <div className="space-y-6" data-testid="mail-health-panel">
      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--danger)] p-3 text-sm text-[var(--danger)]"
          data-testid="health-error"
        >
          {error}
        </div>
      ) : null}

      {notice ? (
        <div
          role="status"
          className="rounded-lg border border-[var(--border-default)] ic-subtle p-3 text-sm"
          data-testid="health-notice"
        >
          {notice}
        </div>
      ) : null}

      {/* Bounce & Complaint Rate Warning */}
      {health.rates.warningAbove3Pct ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--danger)] ic-card p-4"
          data-testid="health-rate-warning"
        >
          <p className="text-sm font-bold text-[var(--danger)]">
            Deliverability Warning: Bounce or complaint rate exceeds 3%
          </p>
          <p className="text-xs ic-muted">
            Bounce rate: {health.rates.bounceRatePct}% · Complaint rate:{" "}
            {health.rates.complaintRatePct}%. Clean your recipient list and verify SPF/DKIM/DMARC.
          </p>
        </div>
      ) : null}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4" data-testid="health-rates-grid">
        <div className="ic-card p-4 space-y-1">
          <p className="text-xs ic-muted">External dispatched</p>
          <p className="text-2xl font-bold" data-testid="health-dispatched">
            {health.rates.dispatched}
          </p>
        </div>
        <div className="ic-card p-4 space-y-1">
          <p className="text-xs ic-muted">Bounce rate ({health.rates.bounced} bounced)</p>
          <p className="text-2xl font-bold" data-testid="health-bounce-rate">
            {health.rates.bounceRatePct}%
          </p>
        </div>
        <div className="ic-card p-4 space-y-1">
          <p className="text-xs ic-muted">Complaint rate ({health.rates.complained} complained)</p>
          <p className="text-2xl font-bold" data-testid="health-complaint-rate">
            {health.rates.complaintRatePct}%
          </p>
        </div>
      </div>

      {/* Real DNS Checks (SPF, DKIM, DMARC) */}
      <div className="ic-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold">DNS Authentication Health (SPF, DKIM, DMARC)</h2>
            <p className="text-xs ic-muted">
              Checked live via DNS for{" "}
              <strong data-testid="health-dns-domain">{health.dns.domain}</strong>
            </p>
          </div>
          <span className="text-xs ic-muted">Checked: {formatDateTime(health.dns.checkedAt)}</span>
        </div>

        <form
          onSubmit={handleSaveAndCheckDns}
          className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
        >
          <div className="flex flex-col gap-1 sm:col-span-2">
            <label htmlFor="health-domain-input" className="text-xs font-semibold">
              Company sending domain
            </label>
            <input
              id="health-domain-input"
              type="text"
              required
              placeholder="e.g. resend.com or yourcompany.com"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              className="ic-input text-sm"
              data-testid="health-domain-input"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="health-dkim-input" className="text-xs font-semibold">
              DKIM selector
            </label>
            <input
              id="health-dkim-input"
              type="text"
              value={dkimSelector}
              onChange={(e) => setDkimSelector(e.target.value)}
              className="ic-input text-sm"
              data-testid="health-dkim-input"
            />
          </div>
          <button
            type="submit"
            disabled={checkingDns}
            className="ic-btn ic-btn-primary text-xs"
            data-testid="health-check-dns-btn"
          >
            {checkingDns ? "Checking DNS…" : "Check live DNS"}
          </button>
        </form>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {(
            [
              {
                key: "spf",
                title: "SPF",
                host: health.dns.domain,
                item: health.dns.spf,
              },
              {
                key: "dkim",
                title: `DKIM (${health.dns.dkim.selector})`,
                host: health.dns.dkim.host,
                item: health.dns.dkim,
              },
              {
                key: "dmarc",
                title: "DMARC",
                host: health.dns.dmarc.host,
                item: health.dns.dmarc,
              },
            ] as const
          ).map((check) => (
            <div
              key={check.key}
              className="rounded-lg border border-[var(--border-default)] p-4 space-y-2 text-xs"
              data-testid={`dns-card-${check.key}`}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="font-bold text-sm">{check.title}</p>
                <span
                  className={`font-bold px-2 py-0.5 rounded border ${dnsStatusBadgeClass(check.item.status)}`}
                  data-testid={`dns-status-${check.key}`}
                >
                  {check.item.status}
                </span>
              </div>
              <p className="ic-muted font-mono break-all">{check.host}</p>
              <p>{check.item.details}</p>
              {check.item.record ? (
                <p className="rounded ic-subtle p-2 font-mono break-all text-[11px]">
                  {check.item.record}
                </p>
              ) : null}
              {check.item.status !== "PASS" ? (
                <div className="rounded border border-[var(--warning)] p-2">
                  <p className="font-bold text-[var(--warning)]">What to fix:</p>
                  <p>{check.item.fixSuggestion}</p>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </div>

      {/* Suppression List Manager */}
      <div className="ic-card p-5 space-y-4" data-testid="suppression-manager-card">
        <h2 className="text-lg font-bold">
          Suppression list manager ({health.suppressions.length})
        </h2>

        <form onSubmit={handleAddSuppression} className="flex flex-wrap gap-2">
          <input
            type="email"
            required
            placeholder="Email to suppress *"
            aria-label="Suppress email"
            value={newSupEmail}
            onChange={(e) => setNewSupEmail(e.target.value)}
            className="ic-input flex-1 text-sm"
            data-testid="suppression-add-email"
          />
          <input
            type="text"
            placeholder="Reason"
            aria-label="Suppression reason"
            value={newSupReason}
            onChange={(e) => setNewSupReason(e.target.value)}
            className="ic-input w-44 text-sm"
            data-testid="suppression-add-reason"
          />
          <button
            type="submit"
            disabled={addingSup}
            className="ic-btn ic-btn-primary text-xs"
            data-testid="suppression-add-btn"
          >
            {addingSup ? "Adding…" : "Add to suppression list"}
          </button>
        </form>

        {health.suppressions.length === 0 ? (
          <p className="text-xs ic-muted">No suppressed addresses for this company.</p>
        ) : (
          <div className="ic-table-wrapper">
            <table className="ic-table" data-testid="suppression-table">
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Reason</th>
                  <th>Added</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {health.suppressions.map((s) => (
                  <tr key={s.id} data-testid={`suppression-row-${s.id}`}>
                    <th className="font-mono">{s.email}</th>
                    <td data-label="Reason">{s.reason || "MANUAL"}</td>
                    <td data-label="Added" className="text-xs ic-muted">
                      {formatDateTime(s.createdAt)}
                    </td>
                    <td data-label="Action">
                      <button
                        type="button"
                        onClick={() => void handleRemoveSuppression(s.id, s.email)}
                        className="ic-btn-sm ic-btn-secondary text-xs text-[var(--danger)]"
                        data-testid={`suppression-remove-${s.id}`}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
