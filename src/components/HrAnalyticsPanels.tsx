"use client";

import { useState } from "react";
import Link from "next/link";
import { buildCsvDocument } from "@/lib/csv-export";

export type AnalyticsScopeView = "ALL" | "EXTERNAL" | "INTERNAL";

export interface HrAnalyticsData {
  scopeView: AnalyticsScopeView;
  timezone: string;
  kpis: {
    totalTargeted: number;
    emailsSent: number;
    emailsReceived: number;
    bounced: number;
    opened: number;
    clicked: number;
    replied: number;
    accepted: number;
    rejected: number;
    needsFollowUp: number;
    noReply: number;
    suppressed: number;
    heldBack: number;
    failed: number;
    complained: number;
  };
  funnel: Array<{ stage: string; count: number; pct: number }>;
  byRecipientCompany: Array<{
    recipientCompany: string;
    totalRecipients: number;
    emailsSent: number;
    emailsReceived: number;
    bounced: number;
    opened: number;
    replied: number;
    accepted: number;
    rejected: number;
    noReply: number;
  }>;
  byPerson: Array<{
    userId: string;
    name: string;
    email: string;
    role: string;
    mailsTotal: number;
    mailsSent: number;
    emailsSent: number;
    emailsReceived: number;
    bounced: number;
    opened: number;
    replied: number;
    accepted: number;
    rejected: number;
    noReply: number;
  }>;
  byHour: Array<{
    hour: number;
    label: string;
    mailsCount: number;
    emailsSent: number;
    bounced: number;
    opened: number;
    replied: number;
  }>;
  internalMetrics: {
    leaves: {
      total: number;
      pending: number;
      approved: number;
      rejected: number;
    };
    announcements: {
      publishedCount: number;
      activeEmployees: number;
      totalReads: number;
      totalPossibleReads: number;
      readRatePct: number;
      items: Array<{
        id: string;
        title: string;
        publishedAt: string | null;
        readCount: number;
        readRatePct: number;
      }>;
    };
  };
}

export interface DailyReportData {
  date: string;
  timezone: string;
  summary: {
    totalMails: number;
    approvedMails: number;
    rejectedMails: number;
    sentMails: number;
    notSentMails: number;
    totalEmails: number;
    approvedEmails: number;
    rejectedEmails: number;
    sentEmails: number;
    notSentEmails: number;
    deliveredEmails: number;
    bouncedEmails: number;
  };
  whyNotSent: Array<{
    reasonKey: string;
    label: string;
    mails: number;
    emails: number;
  }>;
  volumeAlert: {
    threshold: number;
    totalEmails: number;
    sentEmails: number;
    triggered: boolean;
  };
  byPerson: Array<{
    userId: string;
    name: string;
    email: string;
    role: string;
    mailsTotal: number;
    mailsApproved: number;
    mailsRejected: number;
    mailsSent: number;
    mailsNotSent: number;
    emailsTotal: number;
    emailsSent: number;
    emailsNotSent: number;
  }>;
  byCompany: Array<{
    recipientCompany: string;
    mailsCount: number;
    emailsTotal: number;
    emailsSent: number;
    emailsNotSent: number;
    replied: number;
    accepted: number;
    rejected: number;
  }>;
  last7Days: Array<{
    date: string;
    mailsTotal: number;
    mailsApproved: number;
    mailsRejected: number;
    mailsSent: number;
    mailsNotSent: number;
    emailsTotal: number;
    emailsSent: number;
    emailsNotSent: number;
  }>;
}

interface DrilldownMailItem {
  id: string;
  subject: string;
  scope: string;
  type: string;
  status: string;
  recipientCount: number;
  notSentReason: string | null;
  createdAt: string;
  author: { id: string; name: string; email: string; role: string };
  replyCount: number;
}

function downloadCsvFile(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>,
) {
  const csv = buildCsvDocument(headers, rows);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function HorizontalBarChart({
  items,
  valueKey,
  labelKey,
  title,
  color = "var(--brand)",
}: {
  items: Array<Record<string, string | number>>;
  valueKey: string;
  labelKey: string;
  title: string;
  color?: string;
}) {
  const topItems = items
    .slice()
    .sort((a, b) => Number(b[valueKey] || 0) - Number(a[valueKey] || 0))
    .slice(0, 8);
  const maxValue = Math.max(1, ...topItems.map((item) => Number(item[valueKey] || 0)));

  return (
    <div className="ic-card p-5 space-y-4" data-testid="horizontal-bar-chart">
      <h3 className="text-base font-bold">{title}</h3>
      {topItems.length === 0 ? (
        <p className="text-xs ic-muted">No data available yet.</p>
      ) : (
        <div className="space-y-3">
          {topItems.map((item) => {
            const value = Number(item[valueKey] || 0);
            const width = Math.max(value > 0 ? 3 : 0, (value / maxValue) * 100);
            return (
              <div key={String(item[labelKey])} className="space-y-1">
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="font-semibold truncate">{String(item[labelKey])}</span>
                  <span className="ic-muted tabular-nums">{value}</span>
                </div>
                <div className="h-2.5 rounded-full ic-subtle overflow-hidden">
                  <div
                    className="h-full rounded-full transition-[width] duration-300"
                    style={{ width: `${width}%`, backgroundColor: color }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function AnalyticsOverviewView({
  analytics,
  scopeView,
  loadingScope,
  onScopeChange,
  exportBaseUrl,
}: {
  analytics: HrAnalyticsData;
  scopeView: AnalyticsScopeView;
  loadingScope: boolean;
  onScopeChange?: (next: AnalyticsScopeView) => void;
  exportBaseUrl?: string;
}) {
  const k = analytics.kpis;
  const [selectedRecipientCompany, setSelectedRecipientCompany] = useState<string | null>(null);
  const [companyMails, setCompanyMails] = useState<DrilldownMailItem[]>([]);
  const [companyMailsLoading, setCompanyMailsLoading] = useState(false);
  const [companyMailsTotal, setCompanyMailsTotal] = useState(0);

  async function openRecipientCompany(companyName: string) {
    setSelectedRecipientCompany(companyName);
    setCompanyMailsLoading(true);
    try {
      const qs = new URLSearchParams({
        recipientCompany: companyName,
        page: "1",
        limit: "25",
        scope: scopeView === "ALL" ? "" : scopeView,
      });
      if (scopeView === "ALL") qs.delete("scope");
      const res = await fetch(`/api/hr/reports/daily/mails?${qs.toString()}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const json = await res.json();
        setCompanyMails(json.items || []);
        setCompanyMailsTotal(json.total || 0);
      }
    } finally {
      setCompanyMailsLoading(false);
    }
  }
  const activeHours = analytics.byHour.filter(
    (h) => h.mailsCount > 0 || h.emailsSent > 0 || h.opened > 0 || h.replied > 0,
  );
  const displayHours = activeHours.length > 0 ? analytics.byHour : analytics.byHour.slice(8, 19);

  return (
    <div className="space-y-6" data-testid="analytics-overview-panel">
      {/* Scope tabs (All / External / Internal) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {onScopeChange ? (
            (["ALL", "EXTERNAL", "INTERNAL"] as const).map((view) => (
              <button
                key={view}
                type="button"
                disabled={loadingScope}
                onClick={() => onScopeChange(view)}
                className={`ic-btn-sm text-xs ${
                  scopeView === view ? "ic-btn-primary" : "ic-btn-secondary"
                }`}
                data-testid={`analytics-scope-${view}`}
              >
                {view === "ALL" ? "All mail" : view === "EXTERNAL" ? "External" : "Internal"}
              </button>
            ))
          ) : (
            <span className="text-xs font-semibold px-2.5 py-1 rounded ic-subtle border border-[var(--border-default)]">
              Scope: {scopeView}
            </span>
          )}
          <span className="text-xs ic-muted">Timezone: {analytics.timezone}</span>
        </div>
      </div>

      {/* Top KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3" data-testid="analytics-kpis-grid">
        {(
          [
            { label: "Emails sent", value: k.emailsSent, id: "sent" },
            { label: "Emails received", value: k.emailsReceived, id: "received" },
            { label: "Bounced", value: k.bounced, id: "bounced" },
            { label: "Opened", value: k.opened, id: "opened" },
            { label: "Replied", value: k.replied, id: "replied" },
            { label: "Accepted", value: k.accepted, id: "accepted" },
            { label: "Rejected", value: k.rejected, id: "rejected" },
            { label: "No reply", value: k.noReply, id: "no-reply" },
          ] as const
        ).map((card) => (
          <div key={card.id} className="ic-card p-4 space-y-1">
            <p className="text-xs ic-muted">{card.label}</p>
            <p className="text-2xl font-bold" data-testid={`kpi-${card.id}`}>
              {card.value}
            </p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="ic-card p-5 space-y-4" data-testid="delivery-funnel-chart">
          <div>
            <h3 className="text-base font-bold">Delivery funnel</h3>
            <p className="text-xs ic-muted">Email volume across each delivery stage</p>
          </div>
          <div className="space-y-3">
            {analytics.funnel.map((stage, index) => {
              const width = Math.max(4, Math.min(100, stage.pct));
              const colors = ["var(--brand)", "var(--accent)", "var(--success)", "var(--warning)"];
              return (
                <div key={stage.stage}>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="font-semibold">{stage.stage}</span>
                    <span className="ic-muted tabular-nums">
                      {stage.count} ({stage.pct}%)
                    </span>
                  </div>
                  <div className="h-7 overflow-hidden rounded bg-[var(--bg-subtle)]">
                    <div
                      className="flex h-full items-center rounded px-2 text-xs font-bold text-[#171c2c] transition-[width] duration-300"
                      style={{
                        width: `${width}%`,
                        backgroundColor: colors[index % colors.length],
                        minWidth: stage.count > 0 ? "2.5rem" : 0,
                      }}
                    >
                      {stage.count > 0 ? stage.count : ""}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="ic-card p-5 space-y-4" data-testid="leave-status-chart">
          <div>
            <h3 className="text-base font-bold">Leave status</h3>
            <p className="text-xs ic-muted">Internal leave request distribution</p>
          </div>
          {analytics.internalMetrics.leaves.total > 0 ? (
            <div className="flex flex-wrap items-center gap-6">
              {(() => {
                const leaves = analytics.internalMetrics.leaves;
                const total = Math.max(1, leaves.total);
                const pendingEnd = (leaves.pending / total) * 100;
                const approvedEnd = pendingEnd + (leaves.approved / total) * 100;
                return (
                  <div
                    className="h-36 w-36 shrink-0 rounded-full"
                    style={{
                      background: `conic-gradient(var(--warning) 0 ${pendingEnd}%, var(--success) ${pendingEnd}% ${approvedEnd}%, var(--danger) ${approvedEnd}% 100%)`,
                    }}
                    role="img"
                    aria-label={`${leaves.pending} pending, ${leaves.approved} approved, ${leaves.rejected} rejected leave requests`}
                  >
                    <div className="m-5 flex h-24 w-24 items-center justify-center rounded-full bg-[var(--bg-card)] text-center">
                      <div>
                        <p className="text-2xl font-bold">{leaves.total}</p>
                        <p className="text-xs ic-muted">total</p>
                      </div>
                    </div>
                  </div>
                );
              })()}
              <div className="grid grid-cols-1 gap-2 text-sm">
                {[
                  ["Pending", analytics.internalMetrics.leaves.pending, "var(--warning)"],
                  ["Approved", analytics.internalMetrics.leaves.approved, "var(--success)"],
                  ["Rejected", analytics.internalMetrics.leaves.rejected, "var(--danger)"],
                ].map(([label, value, color]) => (
                  <div key={String(label)} className="flex items-center gap-2">
                    <span
                      className="h-3 w-3 rounded-sm"
                      style={{ backgroundColor: String(color) }}
                    />
                    <span>{label}</span>
                    <strong className="tabular-nums">{String(value)}</strong>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs ic-muted">No leave requests for this view yet.</p>
          )}
        </div>
      </div>

      <div className="ic-card p-5 space-y-4" data-testid="hour-heatmap">
        <div>
          <h3 className="text-base font-bold">Hourly activity heat map</h3>
          <p className="text-xs ic-muted">Darker cells indicate stronger email activity</p>
        </div>
        <div className="overflow-x-auto">
          <div className="min-w-[640px]">
            <div className="grid grid-cols-[54px_repeat(24,minmax(18px,1fr))] gap-1 text-[10px]">
              <span />
              {analytics.byHour.map((hour) => (
                <span key={`head-${hour.hour}`} className="text-center ic-muted">
                  {hour.hour % 3 === 0 ? hour.hour : ""}
                </span>
              ))}
            </div>
            {[
              ["Sent", "emailsSent", "var(--brand)"],
              ["Opened", "opened", "var(--accent)"],
              ["Replied", "replied", "var(--success)"],
            ].map(([label, key, color]) => {
              const max = Math.max(
                1,
                ...analytics.byHour.map((hour) =>
                  Number(hour[key as "emailsSent" | "opened" | "replied"] || 0),
                ),
              );
              return (
                <div
                  key={label}
                  className="mt-1 grid grid-cols-[54px_repeat(24,minmax(18px,1fr))] gap-1"
                >
                  <span className="self-center text-xs font-semibold">{label}</span>
                  {analytics.byHour.map((hour) => {
                    const value = Number(hour[key as "emailsSent" | "opened" | "replied"] || 0);
                    const opacity = value === 0 ? 0.08 : 0.18 + (value / max) * 0.82;
                    return (
                      <span
                        key={`${label}-${hour.hour}`}
                        title={`${hour.label}: ${value}`}
                        className="h-7 rounded-sm border border-[var(--border-default)]"
                        style={{ backgroundColor: color, opacity }}
                        aria-label={`${label} at ${hour.label}: ${value}`}
                      />
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <HorizontalBarChart
          items={analytics.byRecipientCompany as unknown as Array<Record<string, string | number>>}
          valueKey="emailsSent"
          labelKey="recipientCompany"
          title="Top recipient companies by emails sent"
          color="var(--brand)"
        />
        <HorizontalBarChart
          items={analytics.byPerson as unknown as Array<Record<string, string | number>>}
          valueKey="emailsSent"
          labelKey="name"
          title="Top people by emails sent"
          color="var(--accent)"
        />
      </div>

      {/* Internal View Section (Leaves & Announcements Read Rate) */}
      {(scopeView === "INTERNAL" || scopeView === "ALL") && (
        <div className="ic-card p-5 space-y-4" data-testid="internal-analytics-section">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold">
                Internal operations (Leaves &amp; Announcements)
              </h3>
              <p className="text-xs ic-muted">
                Internal leave totals and company-wide announcement read rate.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                downloadCsvFile(
                  "announcements-read-rate.csv",
                  ["Title", "Published At", "Read Count", "Read Rate %"],
                  analytics.internalMetrics.announcements.items.map((a) => [
                    a.title,
                    a.publishedAt ?? "",
                    a.readCount,
                    `${a.readRatePct}%`,
                  ]),
                )
              }
              className="ic-btn-sm ic-btn-secondary text-xs"
              data-testid="export-announcements-csv"
            >
              Export CSV
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="rounded border border-[var(--border-default)] p-3">
              <p className="text-xs ic-muted">Leave requests</p>
              <p className="text-lg font-bold" data-testid="internal-leave-total">
                {analytics.internalMetrics.leaves.total}
              </p>
            </div>
            <div className="rounded border border-[var(--border-default)] p-3">
              <p className="text-xs ic-muted">Leave pending</p>
              <p className="text-lg font-bold" data-testid="internal-leave-pending">
                {analytics.internalMetrics.leaves.pending}
              </p>
            </div>
            <div className="rounded border border-[var(--border-default)] p-3">
              <p className="text-xs ic-muted">Leave approved</p>
              <p className="text-lg font-bold" data-testid="internal-leave-approved">
                {analytics.internalMetrics.leaves.approved}
              </p>
            </div>
            <div className="rounded border border-[var(--border-default)] p-3">
              <p className="text-xs ic-muted">Leave rejected</p>
              <p className="text-lg font-bold" data-testid="internal-leave-rejected">
                {analytics.internalMetrics.leaves.rejected}
              </p>
            </div>
            <div className="rounded border border-[var(--border-default)] p-3">
              <p className="text-xs ic-muted">Announcement read rate</p>
              <p className="text-lg font-bold" data-testid="internal-announcement-rate">
                {analytics.internalMetrics.announcements.readRatePct}% (
                {analytics.internalMetrics.announcements.totalReads}/
                {analytics.internalMetrics.announcements.totalPossibleReads})
              </p>
            </div>
          </div>

          {analytics.internalMetrics.announcements.items.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {analytics.internalMetrics.announcements.items.slice(0, 6).map((a) => (
                <div
                  key={`visual-${a.id}`}
                  className="rounded border border-[var(--border-default)] p-3"
                >
                  <div className="mb-2 flex items-center justify-between gap-3 text-xs">
                    <span className="font-semibold truncate">{a.title}</span>
                    <span className="ic-muted tabular-nums">{a.readRatePct}%</span>
                  </div>
                  <div className="h-2.5 overflow-hidden rounded-full ic-subtle">
                    <div
                      className="h-full rounded-full bg-[var(--success)]"
                      style={{ width: `${Math.max(0, Math.min(100, a.readRatePct))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {analytics.internalMetrics.announcements.items.length > 0 ? (
            <div className="ic-table-wrapper">
              <table className="ic-table" data-testid="announcements-table">
                <thead>
                  <tr>
                    <th>Announcement</th>
                    <th>Published</th>
                    <th>Reads</th>
                    <th>Read rate</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.internalMetrics.announcements.items.map((a) => (
                    <tr key={a.id}>
                      <th>{a.title}</th>
                      <td data-label="Published" className="text-xs ic-muted">
                        {a.publishedAt ? a.publishedAt.slice(0, 10) : "—"}
                      </td>
                      <td data-label="Reads">{a.readCount}</td>
                      <td data-label="Read rate">{a.readRatePct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      )}

      {/* Delivery Funnel */}
      <div className="ic-card p-5 space-y-3" data-testid="delivery-funnel-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold">Delivery funnel</h3>
          <div className="flex gap-2">
            {exportBaseUrl ? (
              <a
                href={`${exportBaseUrl}?table=funnel&scope=${scopeView}`}
                className="ic-btn-sm ic-btn-secondary text-xs"
                data-testid="export-funnel-server-csv"
              >
                Download CSV
              </a>
            ) : null}
            <button
              type="button"
              onClick={() =>
                downloadCsvFile(
                  `delivery-funnel-${scopeView.toLowerCase()}.csv`,
                  ["Stage", "Count", "Percent"],
                  analytics.funnel.map((f) => [f.stage, f.count, `${f.pct}%`]),
                )
              }
              className="ic-btn-sm ic-btn-secondary text-xs"
              data-testid="export-funnel-csv"
            >
              Export CSV
            </button>
          </div>
        </div>
        <div className="ic-table-wrapper">
          <table className="ic-table" data-testid="funnel-table">
            <thead>
              <tr>
                <th>Stage</th>
                <th>Emails</th>
                <th>Conversion</th>
                <th>Progress</th>
              </tr>
            </thead>
            <tbody>
              {analytics.funnel.map((f) => (
                <tr key={f.stage}>
                  <th>{f.stage}</th>
                  <td data-label="Emails">{f.count}</td>
                  <td data-label="Conversion">{f.pct}%</td>
                  <td data-label="Progress" className="w-48">
                    <div className="h-2 rounded-full ic-subtle overflow-hidden border border-[var(--border-default)]">
                      <div
                        className="h-full bg-[var(--brand)]"
                        style={{ width: `${Math.min(100, Math.max(0, f.pct))}%` }}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* By Recipient Company */}
      <div className="ic-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold">
            By recipient company ({analytics.byRecipientCompany.length})
          </h3>
          <button
            type="button"
            onClick={() =>
              downloadCsvFile(
                `by-recipient-company-${scopeView.toLowerCase()}.csv`,
                [
                  "Recipient Company",
                  "Targeted",
                  "Sent",
                  "Received",
                  "Bounced",
                  "Opened",
                  "Replied",
                  "Accepted",
                  "Rejected",
                  "No Reply",
                ],
                analytics.byRecipientCompany.map((c) => [
                  c.recipientCompany,
                  c.totalRecipients,
                  c.emailsSent,
                  c.emailsReceived,
                  c.bounced,
                  c.opened,
                  c.replied,
                  c.accepted,
                  c.rejected,
                  c.noReply,
                ]),
              )
            }
            className="ic-btn-sm ic-btn-secondary text-xs"
            data-testid="export-company-csv"
          >
            Export CSV
          </button>
        </div>

        {selectedRecipientCompany ? (
          <div
            className="rounded-lg border border-[var(--brand)] p-4 space-y-3"
            data-testid="recipient-company-detail"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs ic-muted">Recipient company</p>
                <h4 className="text-base font-bold">{selectedRecipientCompany}</h4>
                <p className="text-xs ic-muted">{companyMailsTotal} matching mails</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedRecipientCompany(null);
                  setCompanyMails([]);
                  setCompanyMailsTotal(0);
                }}
                className="ic-btn-sm ic-btn-secondary text-xs"
              >
                Close company view
              </button>
            </div>
            {companyMailsLoading ? (
              <p className="text-xs ic-muted">Loading company mail data…</p>
            ) : companyMails.length === 0 ? (
              <p className="text-xs ic-muted">No matching mails for this company.</p>
            ) : (
              <div className="ic-table-wrapper">
                <table className="ic-table" data-testid="recipient-company-mails-table">
                  <thead>
                    <tr>
                      <th>Subject</th>
                      <th>Author</th>
                      <th>Status</th>
                      <th>Recipients</th>
                      <th>Open</th>
                    </tr>
                  </thead>
                  <tbody>
                    {companyMails.map((mail) => (
                      <tr key={mail.id}>
                        <th>{mail.subject}</th>
                        <td data-label="Author">{mail.author.name}</td>
                        <td data-label="Status">{mail.status}</td>
                        <td data-label="Recipients">{mail.recipientCount}</td>
                        <td data-label="Open">
                          <Link
                            href={`/mails/${mail.id}`}
                            className="ic-btn-sm ic-btn-secondary text-xs"
                          >
                            Mail page
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}

        {analytics.byRecipientCompany.length === 0 ? (
          <p className="text-xs ic-muted">No recipient data for this view yet.</p>
        ) : (
          <div className="ic-table-wrapper">
            <table className="ic-table" data-testid="analytics-by-company-table">
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Sent</th>
                  <th>Received</th>
                  <th>Bounced</th>
                  <th>Opened</th>
                  <th>Replied</th>
                  <th>Accepted</th>
                  <th>Rejected</th>
                  <th>No reply</th>
                  <th>View</th>
                </tr>
              </thead>
              <tbody>
                {analytics.byRecipientCompany.slice(0, 10).map((c) => (
                  <tr key={c.recipientCompany}>
                    <th>{c.recipientCompany}</th>
                    <td data-label="Sent">{c.emailsSent}</td>
                    <td data-label="Received">{c.emailsReceived}</td>
                    <td data-label="Bounced">{c.bounced}</td>
                    <td data-label="Opened">{c.opened}</td>
                    <td data-label="Replied">{c.replied}</td>
                    <td data-label="Accepted">{c.accepted}</td>
                    <td data-label="Rejected">{c.rejected}</td>
                    <td data-label="No reply">{c.noReply}</td>
                    <td data-label="View">
                      <button
                        type="button"
                        onClick={() => void openRecipientCompany(c.recipientCompany)}
                        className="ic-btn-sm ic-btn-secondary text-xs"
                        data-testid={`view-recipient-company-${c.recipientCompany}`}
                      >
                        View data
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* By Person */}
      <div className="ic-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold">By person ({analytics.byPerson.length})</h3>
          <button
            type="button"
            onClick={() =>
              downloadCsvFile(
                `by-person-${scopeView.toLowerCase()}.csv`,
                [
                  "Name",
                  "Email",
                  "Role",
                  "Mails Total",
                  "Mails Sent",
                  "Emails Sent",
                  "Emails Received",
                  "Bounced",
                  "Opened",
                  "Replied",
                  "Accepted",
                  "Rejected",
                  "No Reply",
                ],
                analytics.byPerson.map((p) => [
                  p.name,
                  p.email,
                  p.role,
                  p.mailsTotal,
                  p.mailsSent,
                  p.emailsSent,
                  p.emailsReceived,
                  p.bounced,
                  p.opened,
                  p.replied,
                  p.accepted,
                  p.rejected,
                  p.noReply,
                ]),
              )
            }
            className="ic-btn-sm ic-btn-secondary text-xs"
            data-testid="export-person-csv"
          >
            Export CSV
          </button>
        </div>
        <div className="ic-table-wrapper">
          <table className="ic-table" data-testid="analytics-by-person-table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Mails</th>
                <th>Sent</th>
                <th>Received</th>
                <th>Bounced</th>
                <th>Opened</th>
                <th>Replied</th>
                <th>Accepted</th>
                <th>Rejected</th>
                <th>No reply</th>
              </tr>
            </thead>
            <tbody>
              {analytics.byPerson.map((p) => (
                <tr key={p.userId}>
                  <th>
                    <div>
                      <p className="font-semibold">{p.name}</p>
                      <p className="text-xs ic-muted">{p.role}</p>
                    </div>
                  </th>
                  <td data-label="Mails">{p.mailsTotal}</td>
                  <td data-label="Sent">{p.emailsSent}</td>
                  <td data-label="Received">{p.emailsReceived}</td>
                  <td data-label="Bounced">{p.bounced}</td>
                  <td data-label="Opened">{p.opened}</td>
                  <td data-label="Replied">{p.replied}</td>
                  <td data-label="Accepted">{p.accepted}</td>
                  <td data-label="Rejected">{p.rejected}</td>
                  <td data-label="No reply">{p.noReply}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* By Hour */}
      <div className="ic-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold">By hour ({analytics.timezone})</h3>
          <button
            type="button"
            onClick={() =>
              downloadCsvFile(
                `by-hour-${scopeView.toLowerCase()}.csv`,
                ["Hour", "Mails Created", "Emails Sent", "Opened", "Replied", "Bounced"],
                analytics.byHour.map((h) => [
                  h.label,
                  h.mailsCount,
                  h.emailsSent,
                  h.opened,
                  h.replied,
                  h.bounced,
                ]),
              )
            }
            className="ic-btn-sm ic-btn-secondary text-xs"
            data-testid="export-hour-csv"
          >
            Export CSV
          </button>
        </div>
        <div className="ic-table-wrapper">
          <table className="ic-table" data-testid="analytics-by-hour-table">
            <thead>
              <tr>
                <th>Hour</th>
                <th>Mails</th>
                <th>Emails sent</th>
                <th>Opened</th>
                <th>Replied</th>
                <th>Bounced</th>
              </tr>
            </thead>
            <tbody>
              {displayHours.map((h) => (
                <tr key={h.hour}>
                  <th>{h.label}</th>
                  <td data-label="Mails">{h.mailsCount}</td>
                  <td data-label="Emails sent">{h.emailsSent}</td>
                  <td data-label="Opened">{h.opened}</td>
                  <td data-label="Replied">{h.replied}</td>
                  <td data-label="Bounced">{h.bounced}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function DailyReportView({
  daily,
  loadingDate,
  onDateChange,
  drilldownApiUrl,
}: {
  daily: DailyReportData;
  loadingDate: boolean;
  onDateChange?: (nextDate: string) => void;
  drilldownApiUrl: string;
}) {
  const [drilldownLabel, setDrilldownLabel] = useState<string | null>(null);
  const [drilldownItems, setDrilldownItems] = useState<DrilldownMailItem[]>([]);
  const [drilldownTotal, setDrilldownTotal] = useState(0);
  const [drilldownPage, setDrilldownPage] = useState(1);
  const [drilldownTotalPages, setDrilldownTotalPages] = useState(1);
  const [drilldownFilters, setDrilldownFilters] = useState<Record<string, string>>({});
  const [loadingDrilldown, setLoadingDrilldown] = useState(false);

  async function openDrilldown(label: string, filters: Record<string, string>, page = 1) {
    setLoadingDrilldown(true);
    setDrilldownLabel(label);
    setDrilldownFilters(filters);
    setDrilldownPage(page);
    try {
      const qs = new URLSearchParams({
        date: filters.date || daily.date,
        page: String(page),
        limit: "25",
      });
      if (filters.status) qs.set("status", filters.status);
      if (filters.authorId) qs.set("authorId", filters.authorId);
      if (filters.recipientCompany) qs.set("recipientCompany", filters.recipientCompany);

      const res = await fetch(`${drilldownApiUrl}?${qs.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        setDrilldownItems(json.items || []);
        setDrilldownTotal(json.total || 0);
        setDrilldownTotalPages(json.totalPages || 1);
      }
    } finally {
      setLoadingDrilldown(false);
    }
  }

  return (
    <div className="space-y-6" data-testid="daily-report-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {onDateChange ? (
            <label className="flex items-center gap-2 text-sm font-semibold">
              <span>Report date:</span>
              <input
                type="date"
                value={daily.date}
                disabled={loadingDate}
                onChange={(e) => {
                  if (e.target.value) onDateChange(e.target.value);
                }}
                className="ic-input w-auto text-sm"
                data-testid="daily-report-date-input"
              />
            </label>
          ) : (
            <p className="text-sm font-semibold">
              Report date: <span data-testid="daily-report-date-label">{daily.date}</span>
            </p>
          )}
          <span className="text-xs ic-muted">Timezone: {daily.timezone}</span>
        </div>

        <button
          type="button"
          onClick={() => void openDrilldown(`All mails on ${daily.date}`, { date: daily.date }, 1)}
          className="ic-btn-sm ic-btn-secondary text-xs"
          data-testid="daily-view-all-mails-btn"
        >
          View mail list ({daily.summary.totalMails})
        </button>
      </div>

      {/* High-volume alert */}
      {daily.volumeAlert.triggered ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--warning)] ic-card p-4"
          data-testid="high-volume-alert"
        >
          <p className="text-sm font-bold text-[var(--warning)]">
            High-volume alert: {daily.volumeAlert.totalEmails} emails generated on {daily.date}
          </p>
          <p className="text-xs ic-muted">
            Company threshold is {daily.volumeAlert.threshold} emails/day (
            {daily.volumeAlert.sentEmails} sent).
          </p>
        </div>
      ) : (
        <div
          className="rounded-lg border border-[var(--border-default)] ic-subtle px-4 py-2.5 text-xs ic-muted"
          data-testid="high-volume-status"
        >
          Volume check: {daily.volumeAlert.totalEmails} / {daily.volumeAlert.threshold} company
          daily high-volume alert threshold.
        </div>
      )}

      {/* Daily Summary Cards: Mails & Emails */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3" data-testid="daily-summary-grid">
        <div className="ic-card p-4 space-y-1">
          <p className="text-xs ic-muted">Total generated</p>
          <p className="text-xl font-bold" data-testid="daily-total-mails">
            {daily.summary.totalMails} mails
          </p>
          <p className="text-xs ic-muted" data-testid="daily-total-emails">
            {daily.summary.totalEmails} emails
          </p>
        </div>
        <div className="ic-card p-4 space-y-1">
          <p className="text-xs ic-muted">Approved</p>
          <p className="text-xl font-bold" data-testid="daily-approved-mails">
            {daily.summary.approvedMails} mails
          </p>
          <p className="text-xs ic-muted" data-testid="daily-approved-emails">
            {daily.summary.approvedEmails} emails
          </p>
        </div>
        <div className="ic-card p-4 space-y-1">
          <p className="text-xs ic-muted">Rejected</p>
          <p className="text-xl font-bold" data-testid="daily-rejected-mails">
            {daily.summary.rejectedMails} mails
          </p>
          <p className="text-xs ic-muted" data-testid="daily-rejected-emails">
            {daily.summary.rejectedEmails} emails
          </p>
        </div>
        <div className="ic-card p-4 space-y-1">
          <p className="text-xs ic-muted">Sent</p>
          <p className="text-xl font-bold" data-testid="daily-sent-mails">
            {daily.summary.sentMails} mails
          </p>
          <p className="text-xs ic-muted" data-testid="daily-sent-emails">
            {daily.summary.sentEmails} emails
          </p>
        </div>
        <div className="ic-card p-4 space-y-1">
          <p className="text-xs ic-muted">Not sent</p>
          <p className="text-xl font-bold" data-testid="daily-not-sent-mails">
            {daily.summary.notSentMails} mails
          </p>
          <p className="text-xs ic-muted" data-testid="daily-not-sent-emails">
            {daily.summary.notSentEmails} emails
          </p>
        </div>
      </div>

      {/* Why Not Sent Breakdown */}
      <div className="ic-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold">Why not sent ({daily.date})</h3>
          <button
            type="button"
            onClick={() =>
              downloadCsvFile(
                `daily-why-not-sent-${daily.date}.csv`,
                ["Reason", "Status Key", "Mails", "Emails"],
                daily.whyNotSent.map((w) => [w.label, w.reasonKey, w.mails, w.emails]),
              )
            }
            className="ic-btn-sm ic-btn-secondary text-xs"
            data-testid="export-daily-whynotsent-csv"
          >
            Export CSV
          </button>
        </div>
        <div className="ic-table-wrapper">
          <table className="ic-table" data-testid="daily-why-not-sent-table">
            <thead>
              <tr>
                <th>Reason</th>
                <th>Mails</th>
                <th>Emails</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {daily.whyNotSent.map((w) => (
                <tr key={w.reasonKey}>
                  <th>{w.label}</th>
                  <td data-label="Mails" data-testid={`whynotsent-mails-${w.reasonKey}`}>
                    {w.mails}
                  </td>
                  <td data-label="Emails" data-testid={`whynotsent-emails-${w.reasonKey}`}>
                    {w.emails}
                  </td>
                  <td data-label="Action">
                    <button
                      type="button"
                      disabled={w.mails === 0}
                      onClick={() =>
                        void openDrilldown(
                          `${w.label} (${daily.date})`,
                          { date: daily.date, status: w.reasonKey },
                          1,
                        )
                      }
                      className="ic-btn-sm ic-btn-secondary text-xs"
                      data-testid={`drilldown-status-${w.reasonKey}`}
                    >
                      View mails
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Daily By Person */}
      <div className="ic-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold">Daily by person ({daily.byPerson.length})</h3>
          <button
            type="button"
            onClick={() =>
              downloadCsvFile(
                `daily-by-person-${daily.date}.csv`,
                [
                  "Name",
                  "Email",
                  "Role",
                  "Mails Total",
                  "Mails Approved",
                  "Mails Rejected",
                  "Mails Sent",
                  "Mails Not Sent",
                  "Emails Total",
                  "Emails Sent",
                  "Emails Not Sent",
                ],
                daily.byPerson.map((p) => [
                  p.name,
                  p.email,
                  p.role,
                  p.mailsTotal,
                  p.mailsApproved,
                  p.mailsRejected,
                  p.mailsSent,
                  p.mailsNotSent,
                  p.emailsTotal,
                  p.emailsSent,
                  p.emailsNotSent,
                ]),
              )
            }
            className="ic-btn-sm ic-btn-secondary text-xs"
            data-testid="export-daily-person-csv"
          >
            Export CSV
          </button>
        </div>

        {daily.byPerson.length === 0 ? (
          <p className="text-xs ic-muted">No mails recorded on {daily.date}.</p>
        ) : (
          <div className="ic-table-wrapper">
            <table className="ic-table" data-testid="daily-by-person-table">
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Mails (Sent / Not sent)</th>
                  <th>Approved / Rejected</th>
                  <th>Emails (Sent / Not sent)</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {daily.byPerson.map((p) => (
                  <tr key={p.userId}>
                    <th>
                      <div>
                        <p className="font-semibold">{p.name}</p>
                        <p className="text-xs ic-muted">{p.role}</p>
                      </div>
                    </th>
                    <td data-label="Mails">
                      {p.mailsTotal} ({p.mailsSent} / {p.mailsNotSent})
                    </td>
                    <td data-label="Approved / Rejected">
                      {p.mailsApproved} / {p.mailsRejected}
                    </td>
                    <td data-label="Emails">
                      {p.emailsTotal} ({p.emailsSent} / {p.emailsNotSent})
                    </td>
                    <td data-label="Action">
                      <button
                        type="button"
                        onClick={() =>
                          void openDrilldown(
                            `${p.name} on ${daily.date}`,
                            { date: daily.date, authorId: p.userId },
                            1,
                          )
                        }
                        className="ic-btn-sm ic-btn-secondary text-xs"
                        data-testid={`drilldown-person-${p.userId}`}
                      >
                        View mails
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Daily By Company */}
      <div className="ic-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold">
            Daily by recipient company ({daily.byCompany.length})
          </h3>
          <button
            type="button"
            onClick={() =>
              downloadCsvFile(
                `daily-by-company-${daily.date}.csv`,
                [
                  "Recipient Company",
                  "Mails",
                  "Emails Total",
                  "Emails Sent",
                  "Emails Not Sent",
                  "Replied",
                  "Accepted",
                  "Rejected",
                ],
                daily.byCompany.map((c) => [
                  c.recipientCompany,
                  c.mailsCount,
                  c.emailsTotal,
                  c.emailsSent,
                  c.emailsNotSent,
                  c.replied,
                  c.accepted,
                  c.rejected,
                ]),
              )
            }
            className="ic-btn-sm ic-btn-secondary text-xs"
            data-testid="export-daily-company-csv"
          >
            Export CSV
          </button>
        </div>

        {daily.byCompany.length === 0 ? (
          <p className="text-xs ic-muted">No recipients on {daily.date}.</p>
        ) : (
          <div className="ic-table-wrapper">
            <table className="ic-table" data-testid="daily-by-company-table">
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Mails</th>
                  <th>Emails total</th>
                  <th>Sent / Not sent</th>
                  <th>Accepted / Rejected</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {daily.byCompany.map((c) => (
                  <tr key={c.recipientCompany}>
                    <th>{c.recipientCompany}</th>
                    <td data-label="Mails">{c.mailsCount}</td>
                    <td data-label="Emails">{c.emailsTotal}</td>
                    <td data-label="Sent / Not sent">
                      {c.emailsSent} / {c.emailsNotSent}
                    </td>
                    <td data-label="Outcomes">
                      {c.accepted} / {c.rejected}
                    </td>
                    <td data-label="Action">
                      <button
                        type="button"
                        onClick={() =>
                          void openDrilldown(
                            `${c.recipientCompany} on ${daily.date}`,
                            { date: daily.date, recipientCompany: c.recipientCompany },
                            1,
                          )
                        }
                        className="ic-btn-sm ic-btn-secondary text-xs"
                      >
                        View mails
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Last 7 Days */}
      <div className="ic-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold">Last 7 days</h3>
          <button
            type="button"
            onClick={() =>
              downloadCsvFile(
                `daily-last-7-days-${daily.date}.csv`,
                [
                  "Date",
                  "Mails Total",
                  "Mails Approved",
                  "Mails Rejected",
                  "Mails Sent",
                  "Mails Not Sent",
                  "Emails Total",
                  "Emails Sent",
                  "Emails Not Sent",
                ],
                daily.last7Days.map((d) => [
                  d.date,
                  d.mailsTotal,
                  d.mailsApproved,
                  d.mailsRejected,
                  d.mailsSent,
                  d.mailsNotSent,
                  d.emailsTotal,
                  d.emailsSent,
                  d.emailsNotSent,
                ]),
              )
            }
            className="ic-btn-sm ic-btn-secondary text-xs"
            data-testid="export-last7-csv"
          >
            Export CSV
          </button>
        </div>

        <div className="ic-table-wrapper">
          <table className="ic-table" data-testid="daily-last7-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Mails</th>
                <th>Approved / Rejected</th>
                <th>Sent / Not sent mails</th>
                <th>Emails (Sent / Not sent)</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {daily.last7Days.map((d) => (
                <tr key={d.date}>
                  <th>{d.date}</th>
                  <td data-label="Mails">{d.mailsTotal}</td>
                  <td data-label="Approved / Rejected">
                    {d.mailsApproved} / {d.mailsRejected}
                  </td>
                  <td data-label="Sent / Not sent mails">
                    {d.mailsSent} / {d.mailsNotSent}
                  </td>
                  <td data-label="Emails">
                    {d.emailsTotal} ({d.emailsSent} / {d.emailsNotSent})
                  </td>
                  <td data-label="Action">
                    <button
                      type="button"
                      disabled={d.mailsTotal === 0}
                      onClick={() => void openDrilldown(`Mails on ${d.date}`, { date: d.date }, 1)}
                      className="ic-btn-sm ic-btn-secondary text-xs"
                    >
                      View mails
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Click-through Mail List Drawer */}
      {drilldownLabel ? (
        <div className="ic-card p-5 space-y-3" data-testid="daily-drilldown-panel">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold">
                Mail list: {drilldownLabel} ({drilldownTotal} matching)
              </h3>
              <p className="text-xs ic-muted">
                Page {drilldownPage} of {drilldownTotalPages}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadCsvFile(
                    `drilldown-mails-${daily.date}.csv`,
                    ["ID", "Subject", "Author", "Scope", "Type", "Status", "Recipients", "Created"],
                    drilldownItems.map((m) => [
                      m.id,
                      m.subject,
                      m.author.name,
                      m.scope,
                      m.type,
                      m.status,
                      m.recipientCount,
                      m.createdAt,
                    ]),
                  )
                }
                className="ic-btn-sm ic-btn-secondary text-xs"
                data-testid="export-drilldown-csv"
              >
                Export CSV
              </button>
              <button
                type="button"
                onClick={() => setDrilldownLabel(null)}
                className="ic-btn-sm ic-btn-secondary text-xs"
              >
                Close
              </button>
            </div>
          </div>

          {loadingDrilldown ? (
            <p className="text-xs ic-muted">Loading matching mails…</p>
          ) : drilldownItems.length === 0 ? (
            <p className="text-xs ic-muted">No matching mails for this filter.</p>
          ) : (
            <div className="ic-table-wrapper">
              <table className="ic-table" data-testid="daily-drilldown-table">
                <thead>
                  <tr>
                    <th>Subject</th>
                    <th>Author</th>
                    <th>Scope / Type</th>
                    <th>Status</th>
                    <th>Recipients</th>
                    <th>Open</th>
                  </tr>
                </thead>
                <tbody>
                  {drilldownItems.map((m) => (
                    <tr key={m.id}>
                      <th>{m.subject}</th>
                      <td data-label="Author">{m.author.name}</td>
                      <td data-label="Scope / Type" className="text-xs">
                        {m.scope} · {m.type}
                      </td>
                      <td data-label="Status">{m.status}</td>
                      <td data-label="Recipients">{m.recipientCount}</td>
                      <td data-label="Open">
                        <Link
                          href={`/mails/${m.id}`}
                          className="ic-btn-sm ic-btn-secondary text-xs"
                        >
                          Mail page
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {drilldownTotalPages > 1 ? (
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                disabled={drilldownPage <= 1 || loadingDrilldown}
                onClick={() =>
                  void openDrilldown(drilldownLabel, drilldownFilters, drilldownPage - 1)
                }
                className="ic-btn-sm ic-btn-secondary text-xs"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={drilldownPage >= drilldownTotalPages || loadingDrilldown}
                onClick={() =>
                  void openDrilldown(drilldownLabel, drilldownFilters, drilldownPage + 1)
                }
                className="ic-btn-sm ic-btn-secondary text-xs"
              >
                Next
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
