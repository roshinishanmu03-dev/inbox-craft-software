"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { parseRecipientsCsv, type ParsedRecipient } from "@/lib/csv";
import { AutomationStudioPanel } from "@/components/AutomationStudioPanel";
import { CompanyAnnouncementsBanner } from "@/components/CompanyAnnouncementsBanner";
import { RoleAnalyticsView } from "@/components/RoleAnalyticsView";
import { IT_INDUSTRIES, IT_PURPOSES, MAIL_FORMATS, MAIL_TONES } from "@/lib/it-mail-presets";

interface MailAutoCheck {
  hasWarnings: boolean;
  spamWords: string[];
  unfilledPlaceholders: string[];
  missingRecipientDetails: {
    noRecipients: boolean;
    missingNameCount: number;
    missingCompanyCount: number;
    checkedCount: number;
  };
}

interface QueueMailItem {
  id: string;
  scope: "INTERNAL" | "EXTERNAL";
  type: string;
  ruleLevel: "HR" | "MANAGER";
  subject: string;
  body: string;
  recipientCount: number;
  status: string;
  notSentReason?: string | null;
  isWaitingOver24h: boolean;
  createdAt: string;
  updatedAt: string;
  author: { id: string; name: string; email: string; role: string };
  checks: MailAutoCheck;
  versionCount: number;
  replyCount?: number;
  notes: Array<{
    id: string;
    text: string;
    toRole: string;
    createdAt: string;
    author: { id: string; name: string; role: string };
  }>;
  approvalEvents: Array<{
    id: string;
    action: string;
    note: string | null;
    createdAt: string;
    actor: { id: string; name: string; role: string };
  }>;
}

interface MyManagerMail {
  id: string;
  scope: "INTERNAL" | "EXTERNAL";
  type: string;
  ruleLevel: "HR" | "MANAGER";
  subject: string;
  body: string;
  recipientCount: number;
  status: string;
  createdAt: string;
  updatedAt: string;
  versionCount: number;
  noteCount: number;
  replyCount?: number;
  notes: Array<{
    id: string;
    text: string;
    toRole: string;
    createdAt: string;
    author: { id: string; name: string; role: string };
  }>;
}

interface LeaveItem {
  id: string;
  startDate: string;
  endDate: string;
  reason: string;
  status: string;
  decisionNote: string | null;
  createdAt: string;
  user: { id: string; name: string; email: string; role: string };
  reviewedBy: { name: string; role: string } | null;
  mail: { id: string; subject: string; body: string; createdAt: string } | null;
}

interface DelegationItem {
  id: string;
  reason: string | null;
  fromManager: { id: string; name: string; email: string };
  toManager: { id: string; name: string; email: string };
}

interface TeamNumberRow {
  userId: string;
  name: string;
  email: string;
  drafts: number;
  submitted: number;
  approved: number;
  rejected: number;
  sent: number;
  customerAccepted: number;
  customerRejected: number;
}

interface SharedReportItem {
  id: string;
  title: string;
  token: string;
  reportDate: string;
  createdAt: string;
}

interface ManagerAutomationItem {
  id: string;
  name: string;
  roleScope?: string;
  presetKey?: string | null;
  triggerType: string;
  triggerSource?: string;
  eventName?: string | null;
  cronExpression?: string | null;
  isActive?: boolean;
  nextRunAt?: string | null;
  lastRunAt?: string | null;
  configJson: Record<string, unknown>;
  createdBy?: { id: string; name: string; role: string };
  template?: { id: string; name: string } | null;
  runs?: Array<{
    id: string;
    triggerSource: string;
    status: string;
    mailId: string | null;
    recipientCount: number;
    summary: string | null;
    startedAt: string;
  }>;
}

interface ManagerAlertItem {
  id: string;
  mailId: string;
  replyId: string | null;
  alertType: string;
  message: string;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
  mailSubject: string;
}

export interface ManagerWorkspaceInitialData {
  mailTypeRules: Array<{ id: string; type: string; level: "HR" | "MANAGER" }>;
  templates: Array<{
    id: string;
    name: string;
    type: string;
    scope: "INTERNAL" | "EXTERNAL";
    subject: string;
    body: string;
  }>;
  leaveRequiresHrApproval: boolean;
  teamMembers: Array<{ id: string; name: string; email: string; role: string }>;
  otherManagers: Array<{ id: string; name: string; email: string; role: string }>;
  queueMails: QueueMailItem[];
  myMails: MyManagerMail[];
  leaveRequests: LeaveItem[];
  outgoingDelegation: DelegationItem | null;
  incomingDelegations: DelegationItem[];
  teamNumbers: TeamNumberRow[];
  sharedReports: SharedReportItem[];
  automations: ManagerAutomationItem[];
  managerAlerts?: ManagerAlertItem[];
}

type ManagerTab = "queue" | "compose" | "leave" | "numbers" | "automations";

const QUICK_REJECTION_REASONS = [
  "Off-brand tone",
  "Incomplete information",
  "Wrong target audience",
  "Policy or compliance concern",
] as const;

export function ManagerWorkspaceClient({
  initialData,
  companyName,
  userEmail,
}: {
  initialData: ManagerWorkspaceInitialData;
  companyName: string;
  userEmail: string;
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<ManagerTab>("queue");
  const [data, setData] = useState<ManagerWorkspaceInitialData>(initialData);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Approval Queue state
  const [queueFilter, setQueueFilter] = useState<string>("WAITING_MANAGER");
  const [selectedQueueId, setSelectedQueueId] = useState<string>(
    initialData.queueMails.find((m) => m.status === "WAITING_MANAGER")?.id ||
      initialData.queueMails[0]?.id ||
      "",
  );
  const [reviewNote, setReviewNote] = useState("");
  const [decidingMail, setDecidingMail] = useState(false);
  const [sendingReminders, setSendingReminders] = useState(false);

  // Delegation state
  const [delegateToId, setDelegateToId] = useState(initialData.otherManagers[0]?.id || "");
  const [delegateReason, setDelegateReason] = useState("On leave");
  const [savingDelegation, setSavingDelegation] = useState(false);

  // Manager Compose state
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [scope, setScope] = useState<"INTERNAL" | "EXTERNAL">("EXTERNAL");
  const [mailType, setMailType] = useState(initialData.mailTypeRules[0]?.type || "follow-up");
  const [purpose, setPurpose] = useState("");
  const [tone, setTone] = useState("Professional");
  const [mailFormat, setMailFormat] = useState("Professional email");
  const [mailLength, setMailLength] = useState("Medium");
  const [industry, setIndustry] = useState("");
  const [callToAction, setCallToAction] = useState("");
  const [language, setLanguage] = useState("English");
  const [recipientCompany, setRecipientCompany] = useState("");
  const [contactName, setContactName] = useState("");
  const [keyPoints, setKeyPoints] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [externalRecipients, setExternalRecipients] = useState<ParsedRecipient[]>([]);
  const [csvCountInfo, setCsvCountInfo] = useState("");
  const [manualEmail, setManualEmail] = useState("");
  const [manualImportant, setManualImportant] = useState(false);
  const [selectedInternalEmails, setSelectedInternalEmails] = useState<string[]>([]);
  const [generating, setGenerating] = useState(false);
  const [savingMyMail, setSavingMyMail] = useState(false);

  // Edit manager's own HR-returned mail / draft
  const [editingMyMailId, setEditingMyMailId] = useState<string | null>(null);
  const [editMySubject, setEditMySubject] = useState("");
  const [editMyBody, setEditMyBody] = useState("");
  const [editMyNote, setEditMyNote] = useState("");

  // Leave decision state (shared between Leave tab and inside-mail buttons)
  const [openLeaveMailId, setOpenLeaveMailId] = useState<string | null>(null);
  const [leaveNotes, setLeaveNotes] = useState<Record<string, string>>({});
  const [decidingLeaveId, setDecidingLeaveId] = useState<string | null>(null);

  // Manager Automation state
  const [autoType, setAutoType] = useState<
    "WEEKLY_TEAM_REPORT_TO_HR" | "TEAM_REMINDER" | "RENEWAL_REMINDER"
  >("WEEKLY_TEAM_REPORT_TO_HR");
  const [autoName, setAutoName] = useState("");
  const [autoReportNotes, setAutoReportNotes] = useState("");
  const [autoReminderMessage, setAutoReminderMessage] = useState("");
  const [autoRenewalEmail, setAutoRenewalEmail] = useState("");
  const [autoRenewalDate, setAutoRenewalDate] = useState("");
  const [autoRenewalMailType, setAutoRenewalMailType] = useState("follow-up");
  const [creatingAuto, setCreatingAuto] = useState(false);

  async function refreshWorkspace() {
    const res = await fetch("/api/manager/workspace", { cache: "no-store" });
    if (res.ok) {
      const next = (await res.json()) as ManagerWorkspaceInitialData;
      setData(next);
    }
  }

  async function handleMarkAlertRead(alertId: string) {
    setError("");
    const res = await fetch(`/api/manager/alerts/${alertId}/read`, { method: "POST" });
    if (res.ok) {
      await refreshWorkspace();
    }
  }

  async function handleQueueDecision(
    mailId: string,
    action: "APPROVE" | "REJECT" | "REQUEST_CHANGES" | "REQUEST_HR",
  ) {
    setError("");
    setNotice("");
    setDecidingMail(true);
    try {
      const res = await fetch(`/api/manager/queue/${mailId}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          note: reviewNote,
          reason: reviewNote,
        }),
      });
      const resData = await res.json();
      if (!res.ok) {
        setError(resData.error || "Decision failed.");
        return;
      }
      setReviewNote("");
      await refreshWorkspace();
      setNotice(`Mail updated to ${resData.mail.status}.`);
    } catch {
      setError("Network error submitting review decision.");
    } finally {
      setDecidingMail(false);
    }
  }

  async function handleSend24hReminders() {
    setError("");
    setSendingReminders(true);
    try {
      const res = await fetch("/api/manager/reminders", { method: "POST" });
      const resData = await res.json();
      if (!res.ok) {
        setError(resData.error || "Failed sending reminders.");
        return;
      }
      setNotice(`Sent 24-hour waiting reminder for ${resData.remindedCount} mail(s).`);
    } finally {
      setSendingReminders(false);
    }
  }

  async function handleDelegation(action: "DELEGATE" | "CLEAR") {
    setError("");
    setNotice("");
    setSavingDelegation(true);
    try {
      const res = await fetch("/api/manager/delegations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          action === "CLEAR"
            ? { action: "CLEAR" }
            : { action: "DELEGATE", toManagerId: delegateToId, reason: delegateReason },
        ),
      });
      const resData = await res.json();
      if (!res.ok) {
        setError(resData.error || "Unable to update delegation.");
        return;
      }
      await refreshWorkspace();
      setNotice(
        action === "CLEAR"
          ? "Approval delegation ended."
          : `Delegated approvals to ${resData.delegation.toManager.name}.`,
      );
    } finally {
      setSavingDelegation(false);
    }
  }

  function handleSelectTemplate(templateId: string) {
    setSelectedTemplateId(templateId);
    const tpl = data.templates.find((t) => t.id === templateId);
    if (!tpl) return;
    setScope(tpl.scope);
    setMailType(tpl.type);
    setSubject(tpl.subject);
    setBody(tpl.body);
  }

  async function handleCsvUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseRecipientsCsv(text);
    setExternalRecipients(parsed.recipients);
    setCsvCountInfo(
      `${parsed.validCount} valid, ${parsed.duplicateCount} duplicate(s) removed, ${parsed.invalidCount} invalid.`,
    );
  }

  async function handleGenerateMail() {
    setError("");
    if (!purpose.trim()) {
      setError("Enter a purpose before generating mail.");
      return;
    }
    setGenerating(true);
    try {
      const res = await fetch("/api/manager/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope,
          type: mailType,
          purpose,
          tone,
          recipientCompany,
          contact: contactName,
          keyPoints,
          templateId: selectedTemplateId || undefined,
          format: mailFormat,
          length: mailLength,
          industry,
          callToAction,
          language,
        }),
      });
      const resData = await res.json();
      if (!res.ok) {
        setError(resData.error || "Generation failed.");
        return;
      }
      setSubject(resData.subject);
      setBody(resData.body);
      setNotice(
        resData.source === "gemini"
          ? "Gemini generated a tailored IT mail draft. Review it before sending."
          : resData.source === "anthropic"
            ? "Anthropic generated a tailored IT mail draft. Review it before sending."
            : "AI services were unavailable; a validated IT template draft was created.",
      );
    } finally {
      setGenerating(false);
    }
  }

  async function handleSaveOrSendManagerMail(action: "SAVE_DRAFT" | "SUBMIT") {
    setError("");
    setNotice("");
    const recipients =
      scope === "EXTERNAL"
        ? externalRecipients
        : data.teamMembers
            .filter((u) => selectedInternalEmails.includes(u.email))
            .map((u) => ({ email: u.email, name: u.name, company: companyName }));

    setSavingMyMail(true);
    try {
      const res = await fetch("/api/manager/mails", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          scope,
          type: mailType,
          purpose,
          tone,
          recipientCompany,
          contactName,
          keyPoints,
          subject,
          body,
          recipients,
        }),
      });
      const resData = await res.json();
      if (!res.ok) {
        setError(resData.error || "Unable to process mail.");
        return;
      }
      setPurpose("");
      setSubject("");
      setBody("");
      setExternalRecipients([]);
      setCsvCountInfo("");
      setSelectedInternalEmails([]);
      await refreshWorkspace();
      if (action === "SUBMIT" && resData.mail?.id) {
        router.push(`/mails/${resData.mail.id}`);
        router.refresh();
        return;
      }
      setNotice(
        action === "SAVE_DRAFT"
          ? "Draft saved."
          : resData.mail.status === "WAITING_HR"
            ? "HR-level mail submitted to HR for final approval."
            : "Mail sent directly.",
      );
    } finally {
      setSavingMyMail(false);
    }
  }

  async function handleResubmitOwnMail(action: "SAVE_DRAFT" | "RESUBMIT") {
    if (!editingMyMailId) return;
    setError("");
    const res = await fetch(`/api/manager/mails/${editingMyMailId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        subject: editMySubject,
        body: editMyBody,
        note: editMyNote.trim() || undefined,
      }),
    });
    const resData = await res.json();
    if (!res.ok) {
      setError(resData.error || "Update failed.");
      return;
    }
    setEditingMyMailId(null);
    setEditMyNote("");
    await refreshWorkspace();
    if (resData.mail?.id) {
      router.push(`/mails/${resData.mail.id}`);
      router.refresh();
      return;
    }
    setNotice(`Updated mail to ${resData.mail.status} (v${resData.versionNumber}).`);
  }

  async function handleLeaveDecision(leaveId: string, decision: "APPROVE" | "REJECT") {
    setError("");
    setNotice("");
    setDecidingLeaveId(leaveId);
    try {
      const note = leaveNotes[leaveId] || "";
      const res = await fetch(`/api/manager/leave-requests/${leaveId}/decide`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, note }),
      });
      const resData = await res.json();
      if (!res.ok) {
        setError(resData.error || "Unable to record leave decision.");
        return;
      }
      await refreshWorkspace();
      setNotice(
        `Leave request updated to ${resData.leaveRequest.status}. Staff and HR have been informed.`,
      );
    } finally {
      setDecidingLeaveId(null);
    }
  }

  async function handleCreateAutomation(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    setCreatingAuto(true);
    try {
      const payload =
        autoType === "WEEKLY_TEAM_REPORT_TO_HR"
          ? { triggerType: autoType, name: autoName, notes: autoReportNotes, runNow: true }
          : autoType === "TEAM_REMINDER"
            ? { triggerType: autoType, name: autoName, message: autoReminderMessage, runNow: true }
            : {
                triggerType: autoType,
                name: autoName,
                recipientEmail: autoRenewalEmail,
                renewalDate: autoRenewalDate,
                mailType: autoRenewalMailType,
                runNow: true,
              };

      const res = await fetch("/api/manager/automations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const resData = await res.json();
      if (!res.ok) {
        setError(resData.error || "Failed creating automation.");
        return;
      }
      setAutoName("");
      setAutoReportNotes("");
      setAutoReminderMessage("");
      setAutoRenewalEmail("");
      setAutoRenewalDate("");
      await refreshWorkspace();
      if (resData.mail?.id) {
        router.push(`/mails/${resData.mail.id}`);
        router.refresh();
        return;
      }
      setNotice(`Automation "${resData.automation.name}" executed (${resData.mail?.status}).`);
    } finally {
      setCreatingAuto(false);
    }
  }

  async function handleTriggerAutomation(id: string) {
    setError("");
    const res = await fetch(`/api/manager/automations/${id}/trigger`, { method: "POST" });
    const resData = await res.json();
    if (!res.ok) {
      setError(resData.error || "Trigger failed.");
      return;
    }
    await refreshWorkspace();
    if (resData.mail?.id) {
      router.push(`/mails/${resData.mail.id}`);
      router.refresh();
      return;
    }
    setNotice(`Automation sent/queued mail "${resData.mail.subject}" (${resData.mail.status}).`);
  }

  const overdueMails = data.queueMails.filter((m) => m.isWaitingOver24h);
  const filteredQueue =
    queueFilter === "ALL"
      ? data.queueMails
      : data.queueMails.filter((m) => m.status === queueFilter);
  const selectedQueueMail =
    filteredQueue.find((m) => m.id === selectedQueueId) ?? filteredQueue[0] ?? null;

  const selectedOwnRule = data.mailTypeRules.find(
    (r) => r.type.toLowerCase() === mailType.toLowerCase(),
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Manager Workspace</h1>
        <p className="text-sm ic-muted">
          Review staff external mails, escalate HR-level mails, manage leave approvals, and track
          your team&apos;s metrics.
        </p>
      </div>

      <CompanyAnnouncementsBanner />

      {((data.managerAlerts ?? []).filter((a) => !a.isRead).length > 0 ||
        (data.managerAlerts ?? []).length > 0) && (
        <div
          className="rounded-lg border border-[var(--danger)] ic-card p-4 space-y-2"
          data-testid="manager-alerts-banner"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[var(--danger)]">
              Important customer &amp; angry reply alerts (
              {(data.managerAlerts ?? []).filter((a) => !a.isRead).length} unread)
            </h2>
            <button
              type="button"
              onClick={() => void refreshWorkspace()}
              className="ic-btn-sm ic-btn-secondary text-xs"
            >
              Refresh alerts
            </button>
          </div>
          <ul className="space-y-2 text-xs">
            {(data.managerAlerts ?? []).slice(0, 5).map((alert) => (
              <li
                key={alert.id}
                className={`rounded border border-[var(--border-default)] p-2.5 flex flex-wrap items-center justify-between gap-2 ${
                  alert.isRead ? "opacity-70" : "ic-subtle"
                }`}
                data-testid={`manager-alert-${alert.id}`}
              >
                <div className="space-y-0.5">
                  <p className="font-semibold">
                    {alert.alertType.replace(/_/g, " ")} · {alert.mailSubject}
                  </p>
                  <p className="ic-muted">{alert.message}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link
                    href={`/mails/${alert.mailId}`}
                    className="ic-btn-sm ic-btn-primary text-xs"
                    data-testid={`alert-open-mail-${alert.id}`}
                  >
                    Open mail
                  </Link>
                  {!alert.isRead ? (
                    <button
                      type="button"
                      onClick={() => void handleMarkAlertRead(alert.id)}
                      className="ic-btn-sm ic-btn-secondary text-xs"
                      data-testid={`alert-mark-read-${alert.id}`}
                    >
                      Mark read
                    </button>
                  ) : (
                    <span className="text-[11px] ic-muted self-center">Read</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Accessible Tablist */}
      <div className="ic-tablist" role="tablist" aria-label="Manager workspace sections">
        {(
          [
            {
              id: "queue",
              label: `Approval queue (${data.queueMails.filter((m) => m.status === "WAITING_MANAGER").length})`,
            },
            { id: "compose", label: `Compose & My mails (${data.myMails.length})` },
            {
              id: "leave",
              label: `Leave requests (${data.leaveRequests.filter((l) => l.status === "PENDING").length})`,
            },
            { id: "numbers", label: "Team numbers" },
            { id: "automations", label: `Automations (${data.automations.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            id={`mgr-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className="ic-tab"
            data-testid={`mgr-tab-${tab.id}`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--danger)] p-3 text-sm font-medium text-[var(--danger)]"
          data-testid="mgr-error"
        >
          {error}
        </div>
      ) : null}

      {notice ? (
        <div
          role="status"
          className="rounded-lg border border-[var(--border-default)] ic-subtle p-3 text-sm"
          data-testid="mgr-notice"
        >
          {notice}
        </div>
      ) : null}

      {/* TAB 1: APPROVAL QUEUE */}
      <section role="tabpanel" aria-labelledby="mgr-tab-queue" hidden={activeTab !== "queue"}>
        <div className="space-y-5">
          {overdueMails.length > 0 ? (
            <div
              className="rounded-lg border border-[var(--warning)] p-4 ic-card flex flex-wrap items-center justify-between gap-3"
              data-testid="waiting-24h-banner"
            >
              <div>
                <p className="text-sm font-bold text-[var(--warning)]">
                  Reminder: {overdueMails.length} mail(s) waiting over 24 hours
                </p>
                <p className="text-xs ic-muted">
                  Please review overdue submissions or notify managers.
                </p>
              </div>
              <button
                type="button"
                disabled={sendingReminders}
                onClick={() => void handleSend24hReminders()}
                className="ic-btn-sm ic-btn-secondary text-xs"
                data-testid="send-24h-reminder-btn"
              >
                {sendingReminders ? "Sending…" : "Send 24h reminder email"}
              </button>
            </div>
          ) : null}

          {/* Delegation Bar */}
          <div className="ic-card p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-sm font-semibold">Approval delegation (while on leave)</p>
              {data.incomingDelegations.length > 0 ? (
                <p className="text-xs text-[var(--brand)]" data-testid="incoming-delegation-badge">
                  Acting as delegate for:{" "}
                  {data.incomingDelegations.map((d) => d.fromManager.name).join(", ")}
                </p>
              ) : null}
              {data.outgoingDelegation ? (
                <p className="text-xs ic-muted" data-testid="outgoing-delegation-status">
                  Currently delegated to <strong>{data.outgoingDelegation.toManager.name}</strong> (
                  {data.outgoingDelegation.reason || "On leave"})
                </p>
              ) : (
                <p className="text-xs ic-muted">No active outgoing delegation.</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {data.outgoingDelegation ? (
                <button
                  type="button"
                  disabled={savingDelegation}
                  onClick={() => void handleDelegation("CLEAR")}
                  className="ic-btn-sm ic-btn-secondary text-xs"
                  data-testid="clear-delegation-btn"
                >
                  End delegation
                </button>
              ) : data.otherManagers.length > 0 ? (
                <>
                  <select
                    aria-label="Delegate approvals to manager"
                    value={delegateToId}
                    onChange={(e) => setDelegateToId(e.target.value)}
                    className="ic-input w-auto min-h-[40px] py-1 text-xs"
                    data-testid="delegate-manager-select"
                  >
                    {data.otherManagers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.email})
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    placeholder="Reason"
                    aria-label="Delegation reason"
                    value={delegateReason}
                    onChange={(e) => setDelegateReason(e.target.value)}
                    className="ic-input w-36 min-h-[40px] py-1 text-xs"
                  />
                  <button
                    type="button"
                    disabled={savingDelegation}
                    onClick={() => void handleDelegation("DELEGATE")}
                    className="ic-btn-sm ic-btn-secondary text-xs"
                    data-testid="delegate-approvals-btn"
                  >
                    Delegate approvals
                  </button>
                </>
              ) : (
                <span className="text-xs ic-muted">
                  Add another manager in your company to delegate approvals.
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold">Staff external mail queue</h2>
            <div className="flex items-center gap-2">
              <select
                aria-label="Filter queue status"
                value={queueFilter}
                onChange={(e) => setQueueFilter(e.target.value)}
                className="ic-input w-auto min-h-[40px] py-1 text-sm"
                data-testid="queue-status-filter"
              >
                <option value="WAITING_MANAGER">Waiting Manager</option>
                <option value="WAITING_HR">Waiting HR</option>
                <option value="CHANGES_REQUESTED">Changes Requested</option>
                <option value="APPROVED">Approved</option>
                <option value="QUEUED">Queued</option>
                <option value="SENT">Sent</option>
                <option value="FAILED">Failed / Held Back</option>
                <option value="REJECTED">Rejected</option>
                <option value="ALL">All</option>
              </select>
              <button
                type="button"
                onClick={() => void refreshWorkspace()}
                className="ic-btn-sm ic-btn-secondary text-xs"
                data-testid="mgr-refresh-btn"
              >
                Refresh
              </button>
            </div>
          </div>

          {filteredQueue.length === 0 ? (
            <div className="ic-card p-6 text-center ic-muted text-sm">
              No mails in this queue filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="space-y-2">
                {filteredQueue.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedQueueId(m.id)}
                    className={`w-full text-left ic-card p-3 space-y-1 cursor-pointer ${
                      selectedQueueMail?.id === m.id ? "ring-2 ring-[var(--brand)]" : ""
                    }`}
                    data-testid={`queue-item-${m.id}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold text-sm truncate">{m.subject}</p>
                      {m.isWaitingOver24h ? (
                        <span
                          className="text-[11px] font-bold text-[var(--warning)] shrink-0"
                          data-testid={`overdue-badge-${m.id}`}
                        >
                          &gt;24h
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs ic-muted">
                      {m.author.name} · {m.type} · {m.recipientCount} recipient(s)
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded ic-subtle border border-[var(--border-default)]">
                        {m.status}
                      </span>
                      {m.ruleLevel === "HR" ? (
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded border border-[var(--warning)] text-[var(--warning)]">
                          This needs HR
                        </span>
                      ) : null}
                    </div>
                  </button>
                ))}
              </div>

              {selectedQueueMail ? (
                <div
                  className="lg:col-span-2 ic-card p-5 space-y-5"
                  data-testid="queue-detail-panel"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-lg font-bold">{selectedQueueMail.subject}</h3>
                      <p className="text-xs ic-muted">
                        Author: {selectedQueueMail.author.name} ({selectedQueueMail.author.email}) ·
                        Type: <strong>{selectedQueueMail.type}</strong> · Recipients:{" "}
                        {selectedQueueMail.recipientCount} · Status:{" "}
                        <strong data-testid="queue-detail-status">
                          {selectedQueueMail.status}
                        </strong>
                      </p>
                      {selectedQueueMail.notSentReason ? (
                        <p className="text-xs font-semibold text-[var(--danger)] pt-1">
                          Delivery notice: {selectedQueueMail.notSentReason}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/mails/${selectedQueueMail.id}`}
                        className="ic-btn-sm ic-btn-secondary text-xs"
                        data-testid={`mgr-open-mail-page-${selectedQueueMail.id}`}
                      >
                        Open mail page ({selectedQueueMail.replyCount ?? 0} replies)
                      </Link>
                      {selectedQueueMail.ruleLevel === "HR" ? (
                        <span
                          className="text-xs font-bold px-3 py-1 rounded-full border border-[var(--warning)] text-[var(--warning)]"
                          data-testid="needs-hr-badge"
                        >
                          This needs HR
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {/* Automatic checks */}
                  <div
                    className="rounded-lg border border-[var(--border-default)] ic-subtle p-3 text-xs space-y-1"
                    data-testid="auto-checks-box"
                  >
                    <p className="font-bold">Automatic safety &amp; quality checks</p>
                    <p>
                      Spam words:{" "}
                      {selectedQueueMail.checks.spamWords.length === 0 ? (
                        <span className="text-[var(--success)] font-semibold">None detected</span>
                      ) : (
                        <span className="text-[var(--danger)] font-semibold">
                          {selectedQueueMail.checks.spamWords.join(", ")}
                        </span>
                      )}
                    </p>
                    <p>
                      Unfilled placeholders:{" "}
                      {selectedQueueMail.checks.unfilledPlaceholders.length === 0 ? (
                        <span className="text-[var(--success)] font-semibold">None detected</span>
                      ) : (
                        <span className="text-[var(--danger)] font-semibold">
                          {selectedQueueMail.checks.unfilledPlaceholders.join(", ")}
                        </span>
                      )}
                    </p>
                    <p>
                      Recipient details:{" "}
                      {selectedQueueMail.checks.missingRecipientDetails.noRecipients ? (
                        <span className="text-[var(--danger)] font-semibold">No recipients</span>
                      ) : selectedQueueMail.checks.missingRecipientDetails.missingNameCount > 0 ||
                        selectedQueueMail.checks.missingRecipientDetails.missingCompanyCount > 0 ? (
                        <span className="text-[var(--warning)] font-semibold">
                          {selectedQueueMail.checks.missingRecipientDetails.missingNameCount}{" "}
                          missing name,{" "}
                          {selectedQueueMail.checks.missingRecipientDetails.missingCompanyCount}{" "}
                          missing company (checked{" "}
                          {selectedQueueMail.checks.missingRecipientDetails.checkedCount})
                        </span>
                      ) : (
                        <span className="text-[var(--success)] font-semibold">Complete</span>
                      )}
                    </p>
                  </div>

                  <div className="rounded-lg border border-[var(--border-default)] p-4 whitespace-pre-wrap text-sm">
                    {selectedQueueMail.body}
                  </div>

                  {/* Notes (Staff + Manager + HR notes) */}
                  <div className="space-y-2">
                    <h4 className="text-sm font-bold">
                      Note thread ({selectedQueueMail.notes.length})
                    </h4>
                    {selectedQueueMail.notes.length === 0 ? (
                      <p className="text-xs ic-muted">No notes yet.</p>
                    ) : (
                      <ul className="space-y-2" data-testid="mgr-note-thread">
                        {selectedQueueMail.notes.map((n) => (
                          <li
                            key={n.id}
                            className="rounded border border-[var(--border-default)] ic-subtle p-2.5 text-xs"
                          >
                            <p className="font-semibold">
                              {n.author.name} ({n.author.role}) → {n.toRole}
                            </p>
                            <p>{n.text}</p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* Review actions */}
                  {selectedQueueMail.status === "WAITING_MANAGER" ? (
                    <div className="border-t border-[var(--border-default)] pt-4 space-y-3">
                      {selectedQueueMail.ruleLevel === "HR" ? (
                        <div className="space-y-3">
                          <p className="text-xs font-medium text-[var(--warning)]">
                            This mail type is marked HR-level in company settings. Managers cannot
                            approve it directly—send a request to HR for final decision.
                          </p>
                          <textarea
                            rows={2}
                            placeholder="Optional note for HR…"
                            aria-label="Note for HR"
                            value={reviewNote}
                            onChange={(e) => setReviewNote(e.target.value)}
                            className="ic-input text-sm"
                            data-testid="mgr-review-note"
                          />
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={decidingMail}
                              onClick={() =>
                                void handleQueueDecision(selectedQueueMail.id, "REQUEST_HR")
                              }
                              className="ic-btn ic-btn-primary text-sm"
                              data-testid="mgr-request-hr-btn"
                            >
                              Request HR
                            </button>
                            <button
                              type="button"
                              disabled={decidingMail}
                              onClick={() =>
                                void handleQueueDecision(selectedQueueMail.id, "REQUEST_CHANGES")
                              }
                              className="ic-btn ic-btn-secondary text-sm"
                              data-testid="mgr-request-changes-btn"
                            >
                              Send note to staff
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-3">
                          <div className="flex flex-wrap gap-1.5">
                            <span className="text-xs ic-muted self-center mr-1">
                              Quick reasons:
                            </span>
                            {QUICK_REJECTION_REASONS.map((reason) => (
                              <button
                                key={reason}
                                type="button"
                                onClick={() => setReviewNote(reason)}
                                className="px-2.5 py-1 rounded text-xs ic-subtle border border-[var(--border-default)] cursor-pointer"
                              >
                                {reason}
                              </button>
                            ))}
                          </div>

                          <textarea
                            rows={2}
                            placeholder="Note for staff (required for Request Changes or Reject)…"
                            aria-label="Review note or rejection reason"
                            value={reviewNote}
                            onChange={(e) => setReviewNote(e.target.value)}
                            className="ic-input text-sm"
                            data-testid="mgr-review-note"
                          />

                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={decidingMail}
                              onClick={() =>
                                void handleQueueDecision(selectedQueueMail.id, "APPROVE")
                              }
                              className="ic-btn ic-btn-primary text-sm"
                              data-testid="mgr-approve-btn"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              disabled={decidingMail}
                              onClick={() =>
                                void handleQueueDecision(selectedQueueMail.id, "REQUEST_CHANGES")
                              }
                              className="ic-btn ic-btn-secondary text-sm"
                              data-testid="mgr-request-changes-btn"
                            >
                              Send a note
                            </button>
                            <button
                              type="button"
                              disabled={decidingMail}
                              onClick={() =>
                                void handleQueueDecision(selectedQueueMail.id, "REJECT")
                              }
                              className="ic-btn-sm ic-btn-secondary text-sm text-[var(--danger)]"
                              data-testid="mgr-reject-btn"
                            >
                              Reject
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}
        </div>
      </section>

      {/* TAB 2: COMPOSE & MY MAILS */}
      <section role="tabpanel" aria-labelledby="mgr-tab-compose" hidden={activeTab !== "compose"}>
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 ic-card p-5 space-y-4">
              <h2 className="text-lg font-bold">Compose manager mail</h2>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="flex flex-col gap-1">
                  <label htmlFor="mgr-template" className="text-sm font-semibold">
                    Company template
                  </label>
                  <select
                    id="mgr-template"
                    value={selectedTemplateId}
                    onChange={(e) => handleSelectTemplate(e.target.value)}
                    className="ic-input"
                  >
                    <option value="">Blank (custom)</option>
                    {data.templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="mgr-scope" className="text-sm font-semibold">
                    Scope
                  </label>
                  <select
                    id="mgr-scope"
                    value={scope}
                    onChange={(e) => setScope(e.target.value as "INTERNAL" | "EXTERNAL")}
                    className="ic-input"
                    data-testid="mgr-compose-scope"
                  >
                    <option value="EXTERNAL">EXTERNAL</option>
                    <option value="INTERNAL">INTERNAL (Direct to staff/HR)</option>
                  </select>
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="mgr-type" className="text-sm font-semibold">
                    Mail type
                  </label>
                  <select
                    id="mgr-type"
                    value={mailType}
                    onChange={(e) => setMailType(e.target.value)}
                    className="ic-input"
                    data-testid="mgr-compose-type"
                  >
                    {data.mailTypeRules.map((r) => (
                      <option key={r.id} value={r.type}>
                        {r.type} ({r.level})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {scope === "EXTERNAL" && selectedOwnRule?.level === "HR" ? (
                <p
                  className="text-xs rounded border border-[var(--warning)] p-2.5"
                  data-testid="mgr-own-hr-notice"
                >
                  HR-level type: your own <strong>{selectedOwnRule.type}</strong> mail will be sent
                  to HR for final approval (cannot send directly).
                </p>
              ) : scope === "EXTERNAL" ? (
                <p className="text-xs ic-muted">
                  Manager-level type: your own external mail sends directly.
                </p>
              ) : null}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  list="manager-it-purpose-presets"
                  placeholder="Purpose"
                  aria-label="Purpose"
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  className="ic-input"
                  data-testid="mgr-compose-purpose"
                />
                <datalist id="manager-it-purpose-presets">
                  {IT_PURPOSES.map((preset) => (
                    <option key={preset} value={preset} />
                  ))}
                </datalist>
                <select
                  aria-label="Tone"
                  value={tone}
                  onChange={(e) => setTone(e.target.value)}
                  className="ic-input"
                >
                  {MAIL_TONES.map((preset) => (
                    <option key={preset} value={preset}>
                      {preset}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Recipient company"
                  aria-label="Recipient company"
                  value={recipientCompany}
                  onChange={(e) => setRecipientCompany(e.target.value)}
                  className="ic-input"
                />
                <input
                  type="text"
                  placeholder="Contact name"
                  aria-label="Contact name"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  className="ic-input"
                />
                <select
                  aria-label="Mail format"
                  value={mailFormat}
                  onChange={(e) => setMailFormat(e.target.value)}
                  className="ic-input"
                >
                  {MAIL_FORMATS.map((preset) => (
                    <option key={preset} value={preset}>
                      {preset}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Mail length"
                  value={mailLength}
                  onChange={(e) => setMailLength(e.target.value)}
                  className="ic-input"
                >
                  <option value="Short">Short</option>
                  <option value="Medium">Medium</option>
                  <option value="Detailed">Detailed</option>
                </select>
                <select
                  aria-label="Industry"
                  value={industry}
                  onChange={(e) => setIndustry(e.target.value)}
                  className="ic-input"
                >
                  <option value="">Select IT industry</option>
                  {IT_INDUSTRIES.map((preset) => (
                    <option key={preset} value={preset}>
                      {preset}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Language"
                  aria-label="Language"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="ic-input"
                />
              </div>

              <input
                type="text"
                placeholder="Call to action"
                aria-label="Call to action"
                value={callToAction}
                onChange={(e) => setCallToAction(e.target.value)}
                className="ic-input"
              />

              <textarea
                rows={2}
                placeholder="Key points"
                aria-label="Key points"
                value={keyPoints}
                onChange={(e) => setKeyPoints(e.target.value)}
                className="ic-input"
              />

              <button
                type="button"
                disabled={generating}
                onClick={() => void handleGenerateMail()}
                className="ic-btn-sm ic-btn-secondary"
                data-testid="mgr-generate-btn"
              >
                {generating ? "Generating…" : "Generate mail"}
              </button>

              <input
                type="text"
                placeholder="Subject *"
                aria-label="Subject"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="ic-input"
                data-testid="mgr-compose-subject"
              />
              <textarea
                rows={6}
                placeholder="Mail body *"
                aria-label="Mail body"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="ic-input"
                data-testid="mgr-compose-body"
              />

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={savingMyMail}
                  onClick={() => void handleSaveOrSendManagerMail("SAVE_DRAFT")}
                  className="ic-btn ic-btn-secondary"
                >
                  Save draft
                </button>
                <button
                  type="button"
                  disabled={savingMyMail}
                  onClick={() => void handleSaveOrSendManagerMail("SUBMIT")}
                  className="ic-btn ic-btn-primary"
                  data-testid="mgr-compose-submit-btn"
                >
                  {scope === "INTERNAL"
                    ? "Send internal mail"
                    : selectedOwnRule?.level === "HR"
                      ? "Submit to HR"
                      : "Send directly"}
                </button>
              </div>
            </div>

            <div className="ic-card p-5 space-y-3 h-fit">
              <h3 className="font-bold">Recipients</h3>
              {scope === "EXTERNAL" ? (
                <div className="space-y-3">
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    aria-label="Upload recipients CSV"
                    onChange={handleCsvUpload}
                    className="ic-input text-xs"
                  />
                  {csvCountInfo ? <p className="text-xs ic-muted">{csvCountInfo}</p> : null}
                  <div className="flex gap-2">
                    <input
                      type="email"
                      placeholder="Add email"
                      aria-label="Add external email"
                      value={manualEmail}
                      onChange={(e) => setManualEmail(e.target.value)}
                      className="ic-input text-sm"
                      data-testid="mgr-manual-email"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const em = manualEmail.trim().toLowerCase();
                        if (em && !externalRecipients.some((r) => r.email === em)) {
                          setExternalRecipients((prev) => [
                            ...prev,
                            { email: em, ...(manualImportant ? { isImportant: true } : {}) },
                          ]);
                          setManualEmail("");
                          setManualImportant(false);
                        }
                      }}
                      className="ic-btn-sm ic-btn-secondary text-xs shrink-0"
                      data-testid="mgr-add-email-btn"
                    >
                      Add
                    </button>
                  </div>
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={manualImportant}
                      onChange={(e) => setManualImportant(e.target.checked)}
                    />
                    <span>Important customer</span>
                  </label>
                  <p className="text-xs font-semibold">
                    Valid recipients: {externalRecipients.length}
                  </p>
                </div>
              ) : (
                <div className="space-y-2 max-h-72 overflow-auto">
                  {data.teamMembers
                    .filter((u) => u.email !== userEmail)
                    .map((u) => (
                      <label
                        key={u.id}
                        className="flex items-center gap-2 text-xs p-2 rounded border border-[var(--border-default)] cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={selectedInternalEmails.includes(u.email)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedInternalEmails((prev) => [...prev, u.email]);
                            } else {
                              setSelectedInternalEmails((prev) =>
                                prev.filter((item) => item !== u.email),
                              );
                            }
                          }}
                        />
                        <span>
                          {u.name} ({u.role})
                        </span>
                      </label>
                    ))}
                </div>
              )}
            </div>
          </div>

          {/* Manager's own mails */}
          <div className="ic-card p-5 space-y-3">
            <h3 className="font-bold">My sent &amp; HR-reviewed mails ({data.myMails.length})</h3>
            {data.myMails.length === 0 ? (
              <p className="text-xs ic-muted">You have not created any mails yet.</p>
            ) : (
              <div className="space-y-2" data-testid="mgr-my-mails-list">
                {data.myMails.map((m) => (
                  <div
                    key={m.id}
                    className="rounded border border-[var(--border-default)] p-3 space-y-2 text-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold">{m.subject}</p>
                        <p className="text-xs ic-muted">
                          {m.scope} · {m.type} · Status: <strong>{m.status}</strong> · v
                          {m.versionCount} · {m.replyCount ?? 0} reply(ies)
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Link
                          href={`/mails/${m.id}`}
                          className="ic-btn-sm ic-btn-secondary text-xs"
                          data-testid={`mgr-my-open-mail-page-${m.id}`}
                        >
                          Mail page
                        </Link>
                        {(m.status === "DRAFT" ||
                          m.status === "CHANGES_REQUESTED" ||
                          m.status === "REJECTED") && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMyMailId(m.id);
                              setEditMySubject(m.subject);
                              setEditMyBody(m.body);
                            }}
                            className="ic-btn-sm ic-btn-secondary text-xs"
                          >
                            Edit / Resubmit
                          </button>
                        )}
                      </div>
                    </div>
                    {m.notes.length > 0 ? (
                      <ul className="text-xs space-y-1 ic-subtle p-2 rounded">
                        {m.notes.map((n) => (
                          <li key={n.id}>
                            <strong>
                              {n.author.name} ({n.author.role}):
                            </strong>{" "}
                            {n.text}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ))}
              </div>
            )}

            {editingMyMailId ? (
              <div className="border-t border-[var(--border-default)] pt-4 space-y-2">
                <h4 className="text-sm font-bold">Edit &amp; Resubmit</h4>
                <input
                  type="text"
                  value={editMySubject}
                  onChange={(e) => setEditMySubject(e.target.value)}
                  className="ic-input text-sm"
                />
                <textarea
                  rows={4}
                  value={editMyBody}
                  onChange={(e) => setEditMyBody(e.target.value)}
                  className="ic-input text-sm"
                />
                <input
                  type="text"
                  placeholder="Optional note to HR"
                  value={editMyNote}
                  onChange={(e) => setEditMyNote(e.target.value)}
                  className="ic-input text-sm"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleResubmitOwnMail("RESUBMIT")}
                    className="ic-btn-sm ic-btn-primary text-xs"
                  >
                    Resubmit
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingMyMailId(null)}
                    className="ic-btn-sm ic-btn-secondary text-xs"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </section>

      {/* TAB 3: LEAVE REQUESTS (with in-mail approve/reject buttons) */}
      <section role="tabpanel" aria-labelledby="mgr-tab-leave" hidden={activeTab !== "leave"}>
        <div className="space-y-4">
          <div className="ic-card p-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold">Team leave requests</h2>
            <span
              className="text-xs font-semibold px-3 py-1 rounded-full ic-subtle border border-[var(--border-default)]"
              data-testid="leave-hr-setting-badge"
            >
              Leave also needs HR approval: {data.leaveRequiresHrApproval ? "ON" : "OFF"}
            </span>
          </div>

          {data.leaveRequests.length === 0 ? (
            <div className="ic-card p-6 text-center ic-muted text-sm">
              No team leave requests yet.
            </div>
          ) : (
            <div className="space-y-4" data-testid="mgr-leave-list">
              {data.leaveRequests.map((lr) => (
                <div
                  key={lr.id}
                  className="ic-card p-4 space-y-3"
                  data-testid={`leave-card-${lr.id}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-bold">
                        {lr.user.name}{" "}
                        <span className="text-xs font-normal ic-muted">({lr.user.email})</span>
                      </p>
                      <p className="text-sm">
                        {lr.startDate.slice(0, 10)} → {lr.endDate.slice(0, 10)} ·{" "}
                        <span className="ic-muted">{lr.reason}</span>
                      </p>
                      {lr.decisionNote ? (
                        <p className="text-xs ic-muted pt-1">Decision note: {lr.decisionNote}</p>
                      ) : null}
                    </div>
                    <span
                      className="text-xs font-semibold px-2.5 py-1 rounded-full ic-subtle border border-[var(--border-default)]"
                      data-testid={`leave-status-${lr.id}`}
                    >
                      {lr.status}
                    </span>
                  </div>

                  {lr.mail ? (
                    <div>
                      <button
                        type="button"
                        onClick={() => setOpenLeaveMailId(openLeaveMailId === lr.id ? null : lr.id)}
                        className="text-xs underline ic-muted"
                        data-testid={`toggle-leave-mail-${lr.id}`}
                      >
                        {openLeaveMailId === lr.id
                          ? "Hide leave mail"
                          : "Open leave mail (approve/reject inside mail)"}
                      </button>

                      {openLeaveMailId === lr.id ? (
                        <div
                          className="mt-3 rounded-lg border border-[var(--border-default)] ic-subtle p-4 space-y-3"
                          data-testid={`in-mail-leave-panel-${lr.id}`}
                        >
                          <p className="text-sm font-bold">{lr.mail.subject}</p>
                          <p className="text-xs whitespace-pre-wrap">{lr.mail.body}</p>
                          {lr.status === "PENDING" ? (
                            <div className="border-t border-[var(--border-default)] pt-3 space-y-2">
                              <input
                                type="text"
                                placeholder="Decision note for staff & HR…"
                                aria-label="Decision note inside mail"
                                value={leaveNotes[lr.id] || ""}
                                onChange={(e) =>
                                  setLeaveNotes((prev) => ({
                                    ...prev,
                                    [lr.id]: e.target.value,
                                  }))
                                }
                                className="ic-input text-sm"
                                data-testid={`in-mail-leave-note-${lr.id}`}
                              />
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  disabled={decidingLeaveId === lr.id}
                                  onClick={() => void handleLeaveDecision(lr.id, "APPROVE")}
                                  className="ic-btn-sm ic-btn-primary text-xs"
                                  data-testid={`in-mail-approve-leave-${lr.id}`}
                                >
                                  Approve inside mail
                                </button>
                                <button
                                  type="button"
                                  disabled={decidingLeaveId === lr.id}
                                  onClick={() => void handleLeaveDecision(lr.id, "REJECT")}
                                  className="ic-btn-sm ic-btn-secondary text-xs text-[var(--danger)]"
                                  data-testid={`in-mail-reject-leave-${lr.id}`}
                                >
                                  Reject inside mail
                                </button>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {lr.status === "PENDING" && openLeaveMailId !== lr.id ? (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <input
                        type="text"
                        placeholder="Decision note (sent to staff & HR)…"
                        aria-label="Leave decision note"
                        value={leaveNotes[lr.id] || ""}
                        onChange={(e) =>
                          setLeaveNotes((prev) => ({ ...prev, [lr.id]: e.target.value }))
                        }
                        className="ic-input flex-1 min-h-[42px] text-sm"
                        data-testid={`leave-note-input-${lr.id}`}
                      />
                      <button
                        type="button"
                        disabled={decidingLeaveId === lr.id}
                        onClick={() => void handleLeaveDecision(lr.id, "APPROVE")}
                        className="ic-btn-sm ic-btn-primary text-xs"
                        data-testid={`approve-leave-${lr.id}`}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={decidingLeaveId === lr.id}
                        onClick={() => void handleLeaveDecision(lr.id, "REJECT")}
                        className="ic-btn-sm ic-btn-secondary text-xs text-[var(--danger)]"
                        data-testid={`reject-leave-${lr.id}`}
                      >
                        Reject
                      </button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* TAB 4: TEAM NUMBERS ONLY */}
      <section role="tabpanel" aria-labelledby="mgr-tab-numbers" hidden={activeTab !== "numbers"}>
        <div className="space-y-6">
          <div>
            <h2 id="team-numbers-heading" className="text-lg font-bold">
              Team numbers (per person)
            </h2>
            <p className="text-xs ic-muted">
              Shows individual team member output only. Company-wide analytics are hidden unless HR
              shares a report.
            </p>
          </div>

          <RoleAnalyticsView
            title="Team approval performance"
            subtitle="Per-team delivery stages visible to managers"
            testId="manager-advanced-analytics"
            metrics={[
              {
                label: "Drafts",
                value: data.teamNumbers.reduce((sum, row) => sum + row.drafts, 0),
                testId: "manager-analytics-drafts",
                tone: "accent",
              },
              {
                label: "Submitted",
                value: data.teamNumbers.reduce((sum, row) => sum + row.submitted, 0),
                testId: "manager-analytics-submitted",
                tone: "warning",
              },
              {
                label: "Approved",
                value: data.teamNumbers.reduce((sum, row) => sum + row.approved, 0),
                testId: "manager-analytics-approved",
                tone: "success",
              },
              {
                label: "Sent",
                value: data.teamNumbers.reduce((sum, row) => sum + row.sent, 0),
                testId: "manager-analytics-sent",
                tone: "brand",
              },
              {
                label: "Customer accepted",
                value: data.teamNumbers.reduce((sum, row) => sum + row.customerAccepted, 0),
                testId: "manager-analytics-accepted",
                tone: "success",
              },
              {
                label: "Customer rejected",
                value: data.teamNumbers.reduce((sum, row) => sum + row.customerRejected, 0),
                testId: "manager-analytics-rejected",
                tone: "danger",
              },
              {
                label: "Waiting in queue",
                value: data.queueMails.filter((mail) => mail.status === "WAITING_MANAGER").length,
                testId: "manager-analytics-queue",
                tone: "warning",
              },
              {
                label: "Unread alerts",
                value: (data.managerAlerts ?? []).filter((alert) => !alert.isRead).length,
                testId: "manager-analytics-alerts",
                tone: "accent",
              },
            ]}
          />

          <div
            tabIndex={0}
            role="region"
            aria-labelledby="team-numbers-heading"
            className="ic-table-wrapper"
          >
            <table className="ic-table" data-testid="team-numbers-table">
              <thead>
                <tr>
                  <th>Team member</th>
                  <th>Drafts</th>
                  <th>Submitted</th>
                  <th>Approved</th>
                  <th>Rejected</th>
                  <th>Sent</th>
                  <th>Customer Accepted / Rejected</th>
                </tr>
              </thead>
              <tbody>
                {data.teamNumbers.map((row) => (
                  <tr key={row.userId}>
                    <th>
                      <div>
                        <p className="font-semibold">{row.name}</p>
                        <p className="text-xs ic-muted">{row.email}</p>
                      </div>
                    </th>
                    <td data-label="Drafts">{row.drafts}</td>
                    <td data-label="Submitted">{row.submitted}</td>
                    <td data-label="Approved">{row.approved}</td>
                    <td data-label="Rejected">{row.rejected}</td>
                    <td data-label="Sent">{row.sent}</td>
                    <td data-label="Customer outcomes">
                      {row.customerAccepted} / {row.customerRejected}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="ic-card p-5 space-y-2" data-testid="shared-reports-panel">
            <h3 className="font-bold text-sm">Shared HR reports</h3>
            {data.sharedReports.length === 0 ? (
              <p className="text-xs ic-muted">
                No company-wide HR reports shared yet. Company-wide analytics remain hidden.
              </p>
            ) : (
              <ul className="space-y-2 text-xs">
                {data.sharedReports.map((rep) => (
                  <li
                    key={rep.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--border-default)] p-2.5"
                    data-testid={`mgr-shared-report-${rep.id}`}
                  >
                    <div>
                      <p className="font-semibold">{rep.title}</p>
                      <p className="ic-muted">Date: {rep.reportDate.slice(0, 10)}</p>
                    </div>
                    <Link
                      href={`/reports/shared/${rep.id}`}
                      className="ic-btn-sm ic-btn-secondary text-xs"
                      data-testid={`mgr-open-shared-${rep.id}`}
                    >
                      Open report
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      {/* TAB 5: MANAGER AUTOMATIONS */}
      <section
        role="tabpanel"
        aria-labelledby="mgr-tab-automations"
        hidden={activeTab !== "automations"}
      >
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="ic-card p-5 space-y-4">
            <h2 className="text-lg font-bold">Manager automations</h2>
            <form onSubmit={handleCreateAutomation} className="space-y-3">
              <select
                aria-label="Manager automation type"
                value={autoType}
                onChange={(e) =>
                  setAutoType(
                    e.target.value as
                      "WEEKLY_TEAM_REPORT_TO_HR" | "TEAM_REMINDER" | "RENEWAL_REMINDER",
                  )
                }
                className="ic-input"
                data-testid="mgr-auto-type"
              >
                <option value="WEEKLY_TEAM_REPORT_TO_HR">Weekly team report to HR</option>
                <option value="TEAM_REMINDER">Team reminder</option>
                <option value="RENEWAL_REMINDER">Renewal reminder</option>
              </select>

              <input
                type="text"
                required
                placeholder="Automation name *"
                aria-label="Automation name"
                value={autoName}
                onChange={(e) => setAutoName(e.target.value)}
                className="ic-input"
                data-testid="mgr-auto-name"
              />

              {autoType === "WEEKLY_TEAM_REPORT_TO_HR" ? (
                <textarea
                  rows={3}
                  placeholder="Optional summary notes for HR"
                  aria-label="Report summary notes"
                  value={autoReportNotes}
                  onChange={(e) => setAutoReportNotes(e.target.value)}
                  className="ic-input"
                />
              ) : null}

              {autoType === "TEAM_REMINDER" ? (
                <textarea
                  rows={3}
                  required
                  placeholder="Reminder message to staff *"
                  aria-label="Team reminder message"
                  value={autoReminderMessage}
                  onChange={(e) => setAutoReminderMessage(e.target.value)}
                  className="ic-input"
                  data-testid="mgr-auto-message"
                />
              ) : null}

              {autoType === "RENEWAL_REMINDER" ? (
                <>
                  <input
                    type="email"
                    required
                    placeholder="Customer email *"
                    aria-label="Customer email"
                    value={autoRenewalEmail}
                    onChange={(e) => setAutoRenewalEmail(e.target.value)}
                    className="ic-input"
                    data-testid="mgr-auto-renewal-email"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Renewal date *"
                    aria-label="Renewal date"
                    value={autoRenewalDate}
                    onChange={(e) => setAutoRenewalDate(e.target.value)}
                    className="ic-input"
                    data-testid="mgr-auto-renewal-date"
                  />
                  <select
                    aria-label="Renewal mail type"
                    value={autoRenewalMailType}
                    onChange={(e) => setAutoRenewalMailType(e.target.value)}
                    className="ic-input"
                  >
                    {data.mailTypeRules.map((r) => (
                      <option key={r.id} value={r.type}>
                        {r.type} ({r.level})
                      </option>
                    ))}
                  </select>
                </>
              ) : null}

              <button
                type="submit"
                disabled={creatingAuto}
                className="ic-btn ic-btn-primary w-full"
                data-testid="mgr-auto-submit"
              >
                {creatingAuto ? "Running…" : "Save & run automation"}
              </button>
            </form>
          </div>

          <div className="lg:col-span-2 space-y-3">
            <h3 className="text-lg font-bold">Saved manager automations</h3>
            {data.automations.length === 0 ? (
              <div className="ic-card p-6 text-center ic-muted text-sm">
                No manager automations created yet.
              </div>
            ) : (
              <div className="space-y-2" data-testid="mgr-automations-list">
                {data.automations.map((a) => (
                  <div
                    key={a.id}
                    className="ic-card p-4 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <p className="font-semibold">{a.name}</p>
                      <p className="text-xs ic-muted">{a.triggerType}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleTriggerAutomation(a.id)}
                      className="ic-btn-sm ic-btn-secondary text-xs"
                    >
                      Run now
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="mt-6 pt-6 border-t border-[var(--border-default)] space-y-3">
          <h3 className="text-base font-bold">
            Automation Studio (Schedule, CSV, Webhook, Events &amp; Run History)
          </h3>
          <AutomationStudioPanel
            userRole="MANAGER"
            templates={data.templates}
            mailTypeRules={data.mailTypeRules}
            initialAutomations={data.automations.map((a) => ({
              ...a,
              roleScope: a.roleScope || "MANAGER",
              presetKey: a.presetKey ?? null,
              triggerSource: a.triggerSource || "MANUAL",
              eventName: a.eventName ?? null,
              cronExpression: a.cronExpression ?? null,
              isActive: a.isActive ?? true,
              nextRunAt: a.nextRunAt ?? null,
              lastRunAt: a.lastRunAt ?? null,
              runs: a.runs ?? [],
            }))}
            onRefreshParent={refreshWorkspace}
          />
        </div>
      </section>
    </div>
  );
}
