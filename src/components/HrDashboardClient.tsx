"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AnalyticsOverviewView,
  DailyReportView,
  type AnalyticsScopeView,
  type DailyReportData,
  type HrAnalyticsData,
} from "@/components/HrAnalyticsPanels";
import {
  AutomationStudioPanel,
  type StudioAutomationItem,
  type WebhookKeyItem,
} from "@/components/AutomationStudioPanel";
import { MailHealthPanel, type MailHealthData } from "@/components/MailHealthPanel";

interface TeamUser {
  id: string;
  name: string;
  email: string;
  role: "HR" | "MANAGER" | "STAFF";
  status: "ACTIVE" | "INACTIVE";
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

interface HrMailLinkItem {
  id: string;
  subject: string;
  scope: string;
  type: string;
  status: string;
  authorName: string;
  replyCount: number;
}

interface ReportShareRow {
  id: string;
  title: string;
  reportType: string;
  reportDate: string;
  shareWithManager: boolean;
  shareWithStaff: boolean;
  isRevoked: boolean;
  createdAt: string;
  createdBy: { name: string; email: string };
}

interface HrQueueMailItem {
  id: string;
  type: string;
  subject: string;
  body: string;
  recipientCount: number;
  status: string;
  createdAt: string;
  updatedAt: string;
  author: { id: string; name: string; email: string; role: string };
  checks: {
    hasWarnings: boolean;
    spamWords: string[];
    unfilledPlaceholders: string[];
    missingRecipientDetails: {
      noRecipients: boolean;
      missingNameCount: number;
      missingCompanyCount: number;
    };
  };
  notes: Array<{
    id: string;
    text: string;
    toRole: string;
    createdAt: string;
    author: { id: string; name: string; role: string };
  }>;
}

interface HrAnnouncementItem {
  id: string;
  title: string;
  body: string;
  publishedAt: string | null;
  createdAt: string;
  authorName: string;
  readCount: number;
  possibleReads: number;
  readRatePct: number;
}

interface HrDashboardClientProps {
  companyName: string;
  initialSupportAccess: boolean;
  initialLeaveRequiresHr: boolean;
  initialDailySendCap: number;
  initialHighVolumeThreshold: number;
  initialTestModeEnabled: boolean;
  initialTestModeEmail: string;
  initialUsers: TeamUser[];
  initialMails?: HrMailLinkItem[];
  initialAnalytics: HrAnalyticsData;
  initialDailyReport: DailyReportData;
  initialShares: ReportShareRow[];
  initialMailHealth: MailHealthData;
  initialTemplates: Array<{
    id: string;
    name: string;
    type: string;
    scope: "INTERNAL" | "EXTERNAL";
  }>;
  initialMailTypeRules: Array<{ id: string; type: string; level: "HR" | "MANAGER" }>;
  initialAutomations: StudioAutomationItem[];
  initialWebhookKeys: WebhookKeyItem[];
  initialHrQueue?: HrQueueMailItem[];
  initialAnnouncements?: HrAnnouncementItem[];
}

export function HrDashboardClient({
  companyName,
  initialSupportAccess,
  initialLeaveRequiresHr,
  initialDailySendCap,
  initialHighVolumeThreshold,
  initialTestModeEnabled,
  initialTestModeEmail,
  initialUsers,
  initialMails = [],
  initialAnalytics,
  initialDailyReport,
  initialShares,
  initialMailHealth,
  initialTemplates,
  initialMailTypeRules,
  initialAutomations,
  initialWebhookKeys,
  initialHrQueue = [],
  initialAnnouncements = [],
}: HrDashboardClientProps) {
  const [users, setUsers] = useState<TeamUser[]>(initialUsers);
  const [supportAccess, setSupportAccess] = useState(initialSupportAccess);
  const [leaveRequiresHr, setLeaveRequiresHr] = useState(initialLeaveRequiresHr);
  const [togglingLeaveSetting, setTogglingLeaveSetting] = useState(false);
  const [dailySendCap, setDailySendCap] = useState(initialDailySendCap);
  const [highVolumeThreshold, setHighVolumeThreshold] = useState(initialHighVolumeThreshold);
  const [testModeEnabled, setTestModeEnabled] = useState(initialTestModeEnabled);

  // Analytics & Daily Report state
  const [reportTab, setReportTab] = useState<
    "analytics" | "daily" | "shares" | "queue" | "governance" | "automations" | "health"
  >("analytics");
  const [hrQueue, setHrQueue] = useState<HrQueueMailItem[]>(initialHrQueue);
  const [queueNotes, setQueueNotes] = useState<Record<string, string>>({});
  const [busyQueueId, setBusyQueueId] = useState<string | null>(null);
  const [rules, setRules] =
    useState<Array<{ id: string; type: string; level: "HR" | "MANAGER" }>>(initialMailTypeRules);
  const [newRuleType, setNewRuleType] = useState("");
  const [newRuleLevel, setNewRuleLevel] = useState<"HR" | "MANAGER">("HR");
  const [savingRule, setSavingRule] = useState(false);
  const [announcements, setAnnouncements] = useState<HrAnnouncementItem[]>(initialAnnouncements);
  const [annTitle, setAnnTitle] = useState("");
  const [annBody, setAnnBody] = useState("");
  const [annSendMail, setAnnSendMail] = useState(true);
  const [publishingAnn, setPublishingAnn] = useState(false);
  const [analytics, setAnalytics] = useState<HrAnalyticsData>(initialAnalytics);
  const [scopeView, setScopeView] = useState<AnalyticsScopeView>("ALL");
  const [loadingScope, setLoadingScope] = useState(false);

  const [dailyReport, setDailyReport] = useState<DailyReportData>(initialDailyReport);
  const [loadingDaily, setLoadingDaily] = useState(false);

  const [shares, setShares] = useState<ReportShareRow[]>(initialShares);
  const [shareTitle, setShareTitle] = useState(`Daily Mail Report (${initialDailyReport.date})`);
  const [shareType, setShareType] = useState<"DAILY" | "OVERVIEW">("DAILY");
  const [shareWithManager, setShareWithManager] = useState(true);
  const [shareWithStaff, setShareWithStaff] = useState(false);
  const [savingShare, setSavingShare] = useState(false);
  const [sendingWeeklySummary, setSendingWeeklySummary] = useState(false);
  const [analyticsNotice, setAnalyticsNotice] = useState("");
  const [testModeEmail, setTestModeEmail] = useState(initialTestModeEmail);
  const [savingDeliverySettings, setSavingDeliverySettings] = useState(false);
  const [deliveryNotice, setDeliveryNotice] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"STAFF" | "MANAGER">("STAFF");
  const [submitting, setSubmitting] = useState(false);
  const [togglingSupport, setTogglingSupport] = useState(false);
  const [oneTimeReveal, setOneTimeReveal] = useState<{
    email: string;
    password: string;
    role: string;
  } | null>(null);
  const [error, setError] = useState("");

  async function handleAddMember(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setOneTimeReveal(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/hr/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, role }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to add team member.");
        return;
      }
      setUsers((prev) => [data.user, ...prev]);
      setOneTimeReveal({
        email: data.user.email,
        password: data.oneTimePassword,
        role: data.user.role,
      });
      setName("");
      setEmail("");
    } catch {
      setError("Network error while adding team member.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSupportToggle() {
    setError("");
    setTogglingSupport(true);
    try {
      const next = !supportAccess;
      const res = await fetch("/api/hr/support-access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to update support access.");
        return;
      }
      setSupportAccess(data.company.supportAccessEnabled);
    } catch {
      setError("Network error updating support access.");
    } finally {
      setTogglingSupport(false);
    }
  }

  async function handleLeaveSettingToggle() {
    setError("");
    setTogglingLeaveSetting(true);
    try {
      const next = !leaveRequiresHr;
      const res = await fetch("/api/hr/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leaveRequiresHrApproval: next }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to update leave setting.");
        return;
      }
      setLeaveRequiresHr(data.settings.leaveRequiresHrApproval);
    } finally {
      setTogglingLeaveSetting(false);
    }
  }

  async function handleSaveDeliverySettings(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setDeliveryNotice("");
    setSavingDeliverySettings(true);
    try {
      const res = await fetch("/api/hr/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dailySendCap: Number(dailySendCap),
          highVolumeAlertThreshold: Number(highVolumeThreshold),
          testModeEnabled,
          testModeEmail: testModeEmail.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to save delivery settings.");
        return;
      }
      setDailySendCap(data.settings.dailySendCap);
      if (data.settings.highVolumeAlertThreshold !== undefined) {
        setHighVolumeThreshold(data.settings.highVolumeAlertThreshold);
      }
      setTestModeEnabled(data.settings.testModeEnabled);
      setTestModeEmail(data.settings.testModeEmail || "");
      setDeliveryNotice("Delivery settings saved.");
    } finally {
      setSavingDeliverySettings(false);
    }
  }

  async function handleScopeChange(next: AnalyticsScopeView) {
    setScopeView(next);
    setLoadingScope(true);
    setError("");
    try {
      const res = await fetch(`/api/hr/analytics?scope=${next}`, { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        setAnalytics(json.analytics);
      }
    } finally {
      setLoadingScope(false);
    }
  }

  async function handleDailyDateChange(nextDate: string) {
    setLoadingDaily(true);
    setError("");
    try {
      const res = await fetch(`/api/hr/reports/daily?date=${encodeURIComponent(nextDate)}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const json = await res.json();
        setDailyReport(json.daily);
        setShareTitle(`Daily Mail Report (${nextDate})`);
      }
    } finally {
      setLoadingDaily(false);
    }
  }

  async function handleSendWeeklySummary() {
    setError("");
    setAnalyticsNotice("");
    setSendingWeeklySummary(true);
    try {
      const res = await fetch("/api/hr/reports/weekly-summary", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to send weekly summary email.");
        return;
      }
      setAnalyticsNotice(`Weekly HR summary sent to ${data.sentCount} HR recipient(s).`);
    } finally {
      setSendingWeeklySummary(false);
    }
  }

  async function handleCreateShare(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setAnalyticsNotice("");
    setSavingShare(true);
    try {
      const res = await fetch("/api/hr/reports/shares", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: shareTitle.trim() || `Report (${dailyReport.date})`,
          reportType: shareType,
          reportDate: dailyReport.date,
          shareWithManager,
          shareWithStaff,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to share report.");
        return;
      }
      setShares((prev) => [data.share, ...prev]);
      setAnalyticsNotice(`Shared "${data.share.title}".`);
    } finally {
      setSavingShare(false);
    }
  }

  async function handleUpdateShare(
    shareId: string,
    patch: { shareWithManager?: boolean; shareWithStaff?: boolean; isRevoked?: boolean },
  ) {
    setError("");
    const res = await fetch(`/api/hr/reports/shares/${shareId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Failed to update report share.");
      return;
    }
    setShares((prev) => prev.map((s) => (s.id === shareId ? data.share : s)));
    setAnalyticsNotice(
      patch.isRevoked
        ? `Revoked access to "${data.share.title}".`
        : `Updated share settings for "${data.share.title}".`,
    );
  }

  async function handleHrQueueDecision(
    mailId: string,
    action: "APPROVE" | "REJECT" | "REQUEST_CHANGES",
  ) {
    setError("");
    setAnalyticsNotice("");
    setBusyQueueId(mailId);
    try {
      const noteText = (queueNotes[mailId] || "").trim();
      const res = await fetch(`/api/hr/queue/${mailId}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          note: noteText || undefined,
          reason: noteText || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to submit HR decision.");
        return;
      }
      setHrQueue((prev) => prev.filter((m) => m.id !== mailId));
      setAnalyticsNotice(
        action === "APPROVE"
          ? `HR approved "${data.mail.subject}" and queued delivery.`
          : action === "REQUEST_CHANGES"
            ? `Sent change note on "${data.mail.subject}" back to author and manager.`
            : `HR rejected "${data.mail.subject}".`,
      );
    } finally {
      setBusyQueueId(null);
    }
  }

  async function handleSaveRule(type: string, level: "HR" | "MANAGER") {
    setError("");
    setSavingRule(true);
    try {
      const res = await fetch("/api/hr/mail-type-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, level }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to update mail type rule.");
        return;
      }
      setRules((prev) => {
        const exists = prev.some((r) => r.id === data.rule.id);
        return exists
          ? prev.map((r) => (r.id === data.rule.id ? data.rule : r))
          : [...prev, data.rule];
      });
      setNewRuleType("");
      setAnalyticsNotice(`Rule "${data.rule.type}" set to ${data.rule.level}-level approval.`);
    } finally {
      setSavingRule(false);
    }
  }

  async function handlePublishAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setAnalyticsNotice("");
    setPublishingAnn(true);
    try {
      const res = await fetch("/api/hr/announcements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: annTitle,
          body: annBody,
          sendInternalMail: annSendMail,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to publish announcement.");
        return;
      }
      setAnnouncements((prev) => [data.announcement, ...prev]);
      setAnnTitle("");
      setAnnBody("");
      setAnalyticsNotice(`Published announcement "${data.announcement.title}".`);
    } finally {
      setPublishingAnn(false);
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{companyName} — HR Dashboard</h1>
          <p className="text-sm ic-muted">
            Company-wide email analytics, daily reporting, report sharing, and team controls.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Link
            href="/mail-health"
            className="ic-btn-sm ic-btn-secondary text-xs"
            data-testid="hr-open-mail-health-link"
          >
            Mail Health page
          </Link>
          <button
            type="button"
            disabled={sendingWeeklySummary}
            onClick={() => void handleSendWeeklySummary()}
            className="ic-btn-sm ic-btn-secondary text-xs"
            data-testid="hr-weekly-summary-btn"
          >
            {sendingWeeklySummary ? "Sending summary…" : "Send weekly summary email to HR"}
          </button>
        </div>
      </div>

      {analyticsNotice ? (
        <div
          role="status"
          className="rounded-lg border border-[var(--border-default)] ic-subtle p-3 text-sm"
          data-testid="hr-analytics-notice"
        >
          {analyticsNotice}
        </div>
      ) : null}

      {/* HR Analytics & Reports Section */}
      <section className="space-y-4" aria-label="HR Analytics and Daily Reports">
        <div className="ic-tablist" role="tablist" aria-label="HR analytics sections">
          {(
            [
              { id: "analytics", label: "Analytics (External & Internal)" },
              { id: "daily", label: "Daily report" },
              { id: "shares", label: `Shared reports (${shares.length})` },
              { id: "queue", label: `HR Approvals (${hrQueue.length})` },
              { id: "governance", label: "Announcements & Rules" },
              { id: "automations", label: `Automation Studio (${initialAutomations.length})` },
              { id: "health", label: "Mail Health (DNS & Suppression)" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={reportTab === t.id}
              onClick={() => setReportTab(t.id)}
              className="ic-tab"
              data-testid={`hr-tab-${t.id}`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div role="tabpanel" hidden={reportTab !== "analytics"}>
          <AnalyticsOverviewView
            analytics={analytics}
            scopeView={scopeView}
            loadingScope={loadingScope}
            onScopeChange={(next) => void handleScopeChange(next)}
            exportBaseUrl="/api/hr/reports/export"
          />
        </div>

        <div role="tabpanel" hidden={reportTab !== "daily"} className="space-y-6">
          <DailyReportView
            daily={dailyReport}
            loadingDate={loadingDaily}
            onDateChange={(d) => void handleDailyDateChange(d)}
            drilldownApiUrl="/api/hr/reports/daily/mails"
          />

          {/* Share this daily report */}
          <form
            onSubmit={handleCreateShare}
            className="ic-card p-5 space-y-3"
            data-testid="hr-share-report-form"
          >
            <h3 className="text-base font-bold">
              Share report ({dailyReport.date}) with Manager / Staff
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                required
                value={shareTitle}
                onChange={(e) => setShareTitle(e.target.value)}
                aria-label="Shared report title"
                className="ic-input text-sm"
                data-testid="hr-share-title-input"
              />
              <select
                value={shareType}
                onChange={(e) => setShareType(e.target.value as "DAILY" | "OVERVIEW")}
                aria-label="Report type"
                className="ic-input text-sm"
                data-testid="hr-share-type-select"
              >
                <option value="DAILY">Daily Report ({dailyReport.date})</option>
                <option value="OVERVIEW">Company Analytics Overview</option>
              </select>
              <button
                type="submit"
                disabled={savingShare}
                className="ic-btn ic-btn-primary text-xs"
                data-testid="hr-share-submit-btn"
              >
                {savingShare ? "Sharing…" : "Share report"}
              </button>
            </div>
            <div className="flex flex-wrap gap-5 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={shareWithManager}
                  onChange={(e) => setShareWithManager(e.target.checked)}
                  data-testid="hr-share-manager-checkbox"
                />
                <span>Share with Manager(s)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={shareWithStaff}
                  onChange={(e) => setShareWithStaff(e.target.checked)}
                  data-testid="hr-share-staff-checkbox"
                />
                <span>Share with Staff</span>
              </label>
            </div>
          </form>
        </div>

        <div role="tabpanel" hidden={reportTab !== "shares"} className="space-y-4">
          <div className="ic-card p-5 space-y-3">
            <h3 className="text-base font-bold">Manage shared reports (revocable)</h3>
            {shares.length === 0 ? (
              <p className="text-xs ic-muted">
                No reports shared yet. Share a report from the Daily report tab.
              </p>
            ) : (
              <ul className="space-y-2 text-xs" data-testid="hr-shares-list">
                {shares.map((s) => (
                  <li
                    key={s.id}
                    className="rounded border border-[var(--border-default)] p-3 flex flex-wrap items-center justify-between gap-3"
                    data-testid={`hr-share-row-${s.id}`}
                  >
                    <div className="space-y-0.5">
                      <p className="font-bold text-sm">
                        {s.title}{" "}
                        {s.isRevoked ? (
                          <span className="text-xs text-[var(--danger)]">(REVOKED)</span>
                        ) : null}
                      </p>
                      <p className="ic-muted">
                        {s.reportType} · {s.reportDate} · Manager:{" "}
                        {s.shareWithManager ? "Yes" : "No"} · Staff:{" "}
                        {s.shareWithStaff ? "Yes" : "No"}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Link
                        href={`/reports/shared/${s.id}`}
                        className="ic-btn-sm ic-btn-secondary text-xs"
                      >
                        Preview
                      </Link>
                      <button
                        type="button"
                        onClick={() =>
                          void handleUpdateShare(s.id, { shareWithManager: !s.shareWithManager })
                        }
                        className="ic-btn-sm ic-btn-secondary text-xs"
                        data-testid={`toggle-share-mgr-${s.id}`}
                      >
                        {s.shareWithManager ? "Unshare Manager" : "Share Manager"}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleUpdateShare(s.id, { shareWithStaff: !s.shareWithStaff })
                        }
                        className="ic-btn-sm ic-btn-secondary text-xs"
                        data-testid={`toggle-share-staff-${s.id}`}
                      >
                        {s.shareWithStaff ? "Unshare Staff" : "Share Staff"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleUpdateShare(s.id, { isRevoked: !s.isRevoked })}
                        className="ic-btn-sm ic-btn-secondary text-xs text-[var(--danger)]"
                        data-testid={`revoke-share-${s.id}`}
                      >
                        {s.isRevoked ? "Restore" : "Revoke"}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div role="tabpanel" hidden={reportTab !== "queue"} className="space-y-4">
          <div className="ic-card p-5 space-y-4">
            <h3 className="text-base font-bold">
              HR-level External Mail Approval Queue ({hrQueue.length})
            </h3>
            {hrQueue.length === 0 ? (
              <p className="text-xs ic-muted" data-testid="hr-queue-empty">
                No HR-level mails awaiting final HR decision.
              </p>
            ) : (
              <ul className="space-y-4" data-testid="hr-queue-list">
                {hrQueue.map((mail) => (
                  <li
                    key={mail.id}
                    className="rounded-lg border border-[var(--border-default)] p-4 space-y-3"
                    data-testid={`hr-queue-item-${mail.id}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-bold text-sm">{mail.subject}</p>
                        <p className="text-xs ic-muted">
                          Author: {mail.author.name} ({mail.author.role}) · Type: {mail.type} ·
                          Recipients: {mail.recipientCount}
                        </p>
                      </div>
                      <Link
                        href={`/mails/${mail.id}`}
                        className="ic-btn-sm ic-btn-secondary text-xs"
                      >
                        Full thread
                      </Link>
                    </div>

                    <div className="rounded border border-[var(--border-default)] ic-subtle p-3 text-xs whitespace-pre-wrap">
                      {mail.body}
                    </div>

                    {mail.checks.hasWarnings ? (
                      <div className="rounded border border-[var(--warning)] p-2.5 text-xs">
                        <p className="font-semibold">Automatic check warnings:</p>
                        {mail.checks.spamWords.length > 0 ? (
                          <p>Spam triggers: {mail.checks.spamWords.join(", ")}</p>
                        ) : null}
                        {mail.checks.unfilledPlaceholders.length > 0 ? (
                          <p>
                            Unfilled placeholders: {mail.checks.unfilledPlaceholders.join(", ")}
                          </p>
                        ) : null}
                      </div>
                    ) : null}

                    {mail.notes.length > 0 ? (
                      <div className="space-y-1 text-xs">
                        <p className="font-semibold ic-muted">Review notes:</p>
                        {mail.notes.map((n) => (
                          <div
                            key={n.id}
                            className="rounded border border-[var(--border-default)] p-2"
                          >
                            <span className="font-semibold">
                              {n.author.name} ({n.author.role}):
                            </span>{" "}
                            {n.text}
                          </div>
                        ))}
                      </div>
                    ) : null}

                    <div className="flex flex-col gap-1">
                      <label htmlFor={`hr-q-note-${mail.id}`} className="text-xs font-semibold">
                        HR review note / rejection reason
                      </label>
                      <input
                        id={`hr-q-note-${mail.id}`}
                        type="text"
                        value={queueNotes[mail.id] || ""}
                        onChange={(e) =>
                          setQueueNotes((prev) => ({ ...prev, [mail.id]: e.target.value }))
                        }
                        placeholder="Note to send back to author & manager, or rejection reason…"
                        className="ic-input text-xs"
                        data-testid={`hr-queue-note-${mail.id}`}
                      />
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busyQueueId === mail.id}
                        onClick={() => void handleHrQueueDecision(mail.id, "APPROVE")}
                        className="ic-btn-sm ic-btn-primary text-xs"
                        data-testid={`hr-approve-btn-${mail.id}`}
                      >
                        Approve &amp; send
                      </button>
                      <button
                        type="button"
                        disabled={busyQueueId === mail.id}
                        onClick={() => void handleHrQueueDecision(mail.id, "REQUEST_CHANGES")}
                        className="ic-btn-sm ic-btn-secondary text-xs"
                        data-testid={`hr-changes-btn-${mail.id}`}
                      >
                        Request changes (send note)
                      </button>
                      <button
                        type="button"
                        disabled={busyQueueId === mail.id}
                        onClick={() => void handleHrQueueDecision(mail.id, "REJECT")}
                        className="ic-btn-sm ic-btn-secondary text-xs text-[var(--danger)]"
                        data-testid={`hr-reject-btn-${mail.id}`}
                      >
                        Reject
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div role="tabpanel" hidden={reportTab !== "governance"} className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Announcements publisher & read tracking */}
            <div className="ic-card p-5 space-y-4">
              <h3 className="text-base font-bold">Company-wide Announcements</h3>
              <form
                onSubmit={handlePublishAnnouncement}
                className="space-y-3"
                data-testid="hr-announcement-form"
              >
                <div className="flex flex-col gap-1">
                  <label htmlFor="hr-ann-title" className="text-xs font-semibold">
                    Title
                  </label>
                  <input
                    id="hr-ann-title"
                    type="text"
                    required
                    minLength={3}
                    value={annTitle}
                    onChange={(e) => setAnnTitle(e.target.value)}
                    placeholder="Q4 Holiday & Policy Update"
                    className="ic-input text-xs"
                    data-testid="hr-ann-title"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor="hr-ann-body" className="text-xs font-semibold">
                    Announcement message
                  </label>
                  <textarea
                    id="hr-ann-body"
                    required
                    minLength={5}
                    rows={3}
                    value={annBody}
                    onChange={(e) => setAnnBody(e.target.value)}
                    placeholder="Share important updates with the entire company…"
                    className="ic-input text-xs"
                    data-testid="hr-ann-body"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={annSendMail}
                    onChange={(e) => setAnnSendMail(e.target.checked)}
                    data-testid="hr-ann-send-mail"
                  />
                  <span>Also deliver as internal email to all active employees</span>
                </label>
                <button
                  type="submit"
                  disabled={publishingAnn}
                  className="ic-btn-sm ic-btn-primary text-xs"
                  data-testid="hr-ann-publish-btn"
                >
                  {publishingAnn ? "Publishing…" : "Publish announcement"}
                </button>
              </form>

              <div className="space-y-2 pt-2 border-t border-[var(--border-default)]">
                <p className="text-xs font-semibold ic-muted">
                  Published announcements ({announcements.length})
                </p>
                {announcements.length === 0 ? (
                  <p className="text-xs ic-muted">No announcements published yet.</p>
                ) : (
                  <ul className="space-y-2 text-xs" data-testid="hr-announcements-list">
                    {announcements.map((a) => (
                      <li
                        key={a.id}
                        className="rounded border border-[var(--border-default)] p-2.5 flex items-start justify-between gap-2"
                      >
                        <div>
                          <p className="font-semibold">{a.title}</p>
                          <p className="ic-muted">By {a.authorName}</p>
                        </div>
                        <span className="font-semibold shrink-0">
                          {a.readCount}/{a.possibleReads} read ({a.readRatePct}%)
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {/* HR Mail Type Rules editor */}
            <div className="ic-card p-5 space-y-4">
              <h3 className="text-base font-bold">Mail type approval rules (HR-only)</h3>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newRuleType.trim()) return;
                  void handleSaveRule(newRuleType.trim(), newRuleLevel);
                }}
                className="flex flex-wrap gap-2 items-end"
                data-testid="hr-add-rule-form"
              >
                <input
                  type="text"
                  required
                  value={newRuleType}
                  onChange={(e) => setNewRuleType(e.target.value)}
                  placeholder="Custom mail type…"
                  aria-label="New mail type"
                  className="ic-input text-xs flex-1 min-w-[140px]"
                  data-testid="hr-rule-type-input"
                />
                <select
                  value={newRuleLevel}
                  onChange={(e) => setNewRuleLevel(e.target.value as "HR" | "MANAGER")}
                  aria-label="Approval level"
                  className="ic-input text-xs"
                  data-testid="hr-rule-level-select"
                >
                  <option value="HR">HR-level</option>
                  <option value="MANAGER">MANAGER-level</option>
                </select>
                <button
                  type="submit"
                  disabled={savingRule}
                  className="ic-btn-sm ic-btn-primary text-xs"
                  data-testid="hr-rule-save-btn"
                >
                  Add rule
                </button>
              </form>

              <ul
                className="space-y-1.5 max-h-80 overflow-auto text-xs"
                data-testid="hr-rules-list"
              >
                {rules.map((r) => (
                  <li
                    key={r.id}
                    className="rounded border border-[var(--border-default)] px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <span className="font-medium">{r.type}</span>
                    <button
                      type="button"
                      disabled={savingRule}
                      onClick={() =>
                        void handleSaveRule(r.type, r.level === "HR" ? "MANAGER" : "HR")
                      }
                      className="ic-btn-sm ic-btn-secondary text-xs"
                      data-testid={`hr-toggle-rule-${r.type}`}
                    >
                      {r.level}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        <div role="tabpanel" hidden={reportTab !== "automations"}>
          <AutomationStudioPanel
            userRole="HR"
            templates={initialTemplates}
            mailTypeRules={rules}
            initialAutomations={initialAutomations}
            initialWebhookKeys={initialWebhookKeys}
          />
        </div>

        <div role="tabpanel" hidden={reportTab !== "health"}>
          <MailHealthPanel initialHealth={initialMailHealth} />
        </div>
      </section>

      {/* Placeholder summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="ic-card p-4">
          <p className="text-xs ic-muted">Team members in {companyName}</p>
          <p className="text-2xl font-bold">{users.length}</p>
        </div>
        <div className="ic-card p-4 flex flex-col justify-between gap-2">
          <div>
            <p className="text-xs ic-muted">Leave also needs HR approval</p>
            <p className="text-sm font-semibold">
              {leaveRequiresHr ? "ON (HR final sign-off)" : "OFF (Manager decides)"}
            </p>
          </div>
          <button
            type="button"
            disabled={togglingLeaveSetting}
            onClick={handleLeaveSettingToggle}
            className="ic-btn-sm ic-btn-secondary text-xs w-fit"
            data-testid="hr-leave-setting-toggle"
          >
            {leaveRequiresHr ? "Turn OFF HR leave step" : "Turn ON HR leave step"}
          </button>
        </div>
        <div className="ic-card p-4 flex flex-col justify-between gap-2">
          <div>
            <p className="text-xs ic-muted">Root Support Access</p>
            <p className="text-sm font-semibold">
              {supportAccess ? "Granted (audit logged)" : "Private (root cannot read mails)"}
            </p>
          </div>
          <button
            type="button"
            disabled={togglingSupport}
            onClick={handleSupportToggle}
            className="ic-btn-sm ic-btn-secondary text-xs w-fit"
            data-testid="hr-support-access-toggle"
          >
            {supportAccess ? "Revoke support access" : "Grant support access"}
          </button>
        </div>
      </div>

      {/* Delivery Cap, High-Volume Threshold & Test Mode Settings */}
      <form
        onSubmit={handleSaveDeliverySettings}
        className="ic-card p-5 grid grid-cols-1 sm:grid-cols-5 gap-4 items-end"
      >
        <div className="flex flex-col gap-1">
          <label htmlFor="hr-daily-cap" className="text-xs font-semibold">
            Daily send cap
          </label>
          <input
            id="hr-daily-cap"
            type="text"
            inputMode="numeric"
            pattern="\d+"
            value={String(dailySendCap)}
            onChange={(e) => setDailySendCap(Number(e.target.value) || 1)}
            className="ic-input min-h-[42px] text-sm"
            data-testid="hr-daily-cap-input"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="hr-volume-threshold" className="text-xs font-semibold">
            High-volume alert/day
          </label>
          <input
            id="hr-volume-threshold"
            type="text"
            inputMode="numeric"
            pattern="\d+"
            value={String(highVolumeThreshold)}
            onChange={(e) => setHighVolumeThreshold(Number(e.target.value) || 1)}
            className="ic-input min-h-[42px] text-sm"
            data-testid="hr-volume-threshold-input"
          />
        </div>

        <label className="flex items-center gap-2 text-xs font-semibold pb-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={testModeEnabled}
            onChange={(e) => setTestModeEnabled(e.target.checked)}
            data-testid="hr-test-mode-checkbox"
          />
          <span>Test mode (single test address)</span>
        </label>

        <div className="flex flex-col gap-1">
          <label htmlFor="hr-test-email" className="text-xs font-semibold">
            Test destination email
          </label>
          <input
            id="hr-test-email"
            type="email"
            placeholder="qa@company.io"
            value={testModeEmail}
            onChange={(e) => setTestModeEmail(e.target.value)}
            className="ic-input min-h-[42px] text-sm"
            data-testid="hr-test-email-input"
          />
        </div>

        <div className="flex flex-col gap-1">
          <button
            type="submit"
            disabled={savingDeliverySettings}
            className="ic-btn-sm ic-btn-primary text-xs"
            data-testid="hr-save-delivery-btn"
          >
            {savingDeliverySettings ? "Saving…" : "Save delivery settings"}
          </button>
          {deliveryNotice ? (
            <p className="text-[11px] text-[var(--success)]" data-testid="hr-delivery-notice">
              {deliveryNotice}
            </p>
          ) : null}
        </div>
      </form>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--danger)] p-3 text-sm text-[var(--danger)]"
          data-testid="hr-error"
        >
          {error}
        </div>
      ) : null}

      {oneTimeReveal ? (
        <div
          role="status"
          className="rounded-lg border border-[var(--warning)] p-4 ic-card space-y-1"
          data-testid="hr-one-time-password"
        >
          <p className="text-sm font-bold">
            Added {oneTimeReveal.role} user — Save this one-time password (shown once)
          </p>
          <p className="text-sm">
            Email: <span className="font-mono">{oneTimeReveal.email}</span>
          </p>
          <p className="text-sm">
            One-time password:{" "}
            <code className="font-mono font-bold px-2 py-0.5 rounded ic-subtle select-all">
              {oneTimeReveal.password}
            </code>
          </p>
        </div>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="ic-card p-5 space-y-4" aria-labelledby="hr-add-user-heading">
          <h2 id="hr-add-user-heading" className="text-lg font-bold">
            Add staff or manager
          </h2>
          <form onSubmit={handleAddMember} className="space-y-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="hr-user-name" className="text-sm font-semibold">
                Full name <span aria-hidden="true">*</span>
              </label>
              <input
                id="hr-user-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="ic-input"
                data-testid="hr-add-name"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="hr-user-email" className="text-sm font-semibold">
                Work email <span aria-hidden="true">*</span>
              </label>
              <input
                id="hr-user-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="ic-input"
                data-testid="hr-add-email"
              />
            </div>

            <fieldset className="space-y-1.5">
              <legend className="text-sm font-semibold">Role inside {companyName}</legend>
              <div className="grid grid-cols-2 gap-2">
                {(["STAFF", "MANAGER"] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRole(r)}
                    className={`ic-btn-sm text-xs ${
                      role === r ? "ic-btn-primary" : "ic-btn-secondary"
                    }`}
                    data-testid={`hr-role-${r}`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </fieldset>

            <button
              type="submit"
              disabled={submitting}
              className="ic-btn ic-btn-primary w-full"
              data-testid="hr-add-submit"
            >
              {submitting ? "Adding…" : "Add to company"}
            </button>
          </form>
        </section>

        <section className="lg:col-span-2 space-y-3" aria-labelledby="hr-team-heading">
          <h2 id="hr-team-heading" className="text-lg font-bold">
            {companyName} team ({users.length})
          </h2>

          <div
            tabIndex={0}
            role="region"
            aria-labelledby="hr-team-heading"
            className="ic-table-wrapper"
          >
            <table className="ic-table" data-testid="hr-team-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Password state</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <th>
                      <div>
                        <p className="font-semibold">{u.name}</p>
                        <p className="text-xs ic-muted">{u.email}</p>
                      </div>
                    </th>
                    <td data-label="Role">
                      <span className="text-xs font-semibold px-2 py-0.5 rounded ic-subtle border border-[var(--border-default)]">
                        {u.role}
                      </span>
                    </td>
                    <td data-label="Status">{u.status}</td>
                    <td data-label="Password state" className="text-xs ic-muted">
                      {u.mustChangePassword ? "Pending first login change" : "Permanent"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Company mails & reply tracking access for HR */}
      <section className="ic-card p-5 space-y-3" aria-labelledby="hr-mails-heading">
        <h2 id="hr-mails-heading" className="text-lg font-bold">
          Company mails &amp; reply threads ({initialMails.length})
        </h2>
        {initialMails.length === 0 ? (
          <p className="text-xs ic-muted">No mails created in your company yet.</p>
        ) : (
          <ul className="space-y-2 text-xs" data-testid="hr-mails-list">
            {initialMails.map((m) => (
              <li
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--border-default)] p-3"
              >
                <div>
                  <p className="font-semibold text-sm">{m.subject}</p>
                  <p className="ic-muted">
                    {m.authorName} · {m.scope} · {m.type} · {m.status} · {m.replyCount} reply(ies)
                  </p>
                </div>
                <Link
                  href={`/mails/${m.id}`}
                  className="ic-btn-sm ic-btn-secondary text-xs"
                  data-testid={`hr-open-mail-${m.id}`}
                >
                  Open mail page
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
