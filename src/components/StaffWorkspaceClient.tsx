"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { parseRecipientsCsv, type ParsedRecipient } from "@/lib/csv";
import { AutomationStudioPanel } from "@/components/AutomationStudioPanel";
import { CompanyAnnouncementsBanner } from "@/components/CompanyAnnouncementsBanner";
import { formatDateTime } from "@/lib/format";
import { RoleAnalyticsView } from "@/components/RoleAnalyticsView";
import { IT_INDUSTRIES, IT_PURPOSES, MAIL_FORMATS, MAIL_TONES } from "@/lib/it-mail-presets";

interface TemplateItem {
  id: string;
  name: string;
  type: string;
  scope: "INTERNAL" | "EXTERNAL";
  subject: string;
  body: string;
}

interface MailTypeRuleItem {
  id: string;
  type: string;
  level: "HR" | "MANAGER";
}

interface ColleagueItem {
  id: string;
  name: string;
  email: string;
  role: string;
}

interface MailSummaryItem {
  id: string;
  scope: "INTERNAL" | "EXTERNAL";
  type: string;
  purpose: string | null;
  tone: string | null;
  recipientCompany: string | null;
  contactName: string | null;
  keyPoints: string | null;
  subject: string;
  body: string;
  recipientCount: number;
  status: string;
  notSentReason?: string | null;
  replyToAddress?: string | null;
  createdAt: string;
  updatedAt: string;
  _count: { versions: number; notes: number; replies?: number };
  latestNote: {
    id: string;
    text: string;
    toRole: string;
    createdAt: string;
    author: { name: string; role: string };
  } | null;
}

interface MailDetailItem {
  id: string;
  scope: "INTERNAL" | "EXTERNAL";
  type: string;
  purpose: string | null;
  tone: string | null;
  recipientCompany: string | null;
  contactName: string | null;
  keyPoints: string | null;
  subject: string;
  body: string;
  recipientCount: number;
  status: string;
  notSentReason?: string | null;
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
  approvalEvents: Array<{
    id: string;
    action: string;
    note: string | null;
    createdAt: string;
    actor: { name: string; role: string };
  }>;
  recipients: Array<{
    id: string;
    email: string;
    name: string | null;
    company: string | null;
    deliveryStatus: string;
    notSentReason?: string | null;
    replyOutcome: string;
  }>;
}

interface LeaveRequestItem {
  id: string;
  startDate: string;
  endDate: string;
  reason: string;
  status: string;
  decisionNote: string | null;
  mailId: string | null;
  createdAt: string;
  reviewedBy: { name: string; role: string } | null;
}

interface AutomationItem {
  id: string;
  name: string;
  roleScope?: string;
  presetKey?: string | null;
  triggerType: string;
  triggerSource?: string;
  eventName?: string | null;
  cronExpression?: string | null;
  isActive: boolean;
  nextRunAt?: string | null;
  lastRunAt?: string | null;
  configJson: Record<string, unknown>;
  createdAt: string;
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

interface StaffNumbers {
  drafts: number;
  submitted: number;
  approved: number;
  rejected: number;
  sent: number;
  received: number;
  acceptedByCustomers: number;
  rejectedByCustomers: number;
}

interface StaffSharedReport {
  id: string;
  title: string;
  reportType: string;
  reportDate: string;
  createdAt: string;
}

export interface StaffWorkspaceInitialData {
  templates: TemplateItem[];
  mailTypeRules: MailTypeRuleItem[];
  colleagues: ColleagueItem[];
  mails: MailSummaryItem[];
  leaveRequests: LeaveRequestItem[];
  automations: AutomationItem[];
  numbers: StaffNumbers;
  sharedReports?: StaffSharedReport[];
}

type StaffTab = "compose" | "mails" | "leave" | "automations" | "numbers";

export function StaffWorkspaceClient({
  initialData,
  companyName,
  userEmail,
}: {
  initialData: StaffWorkspaceInitialData;
  companyName: string;
  userEmail: string;
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<StaffTab>("compose");
  const [mails, setMails] = useState<MailSummaryItem[]>(initialData.mails);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequestItem[]>(initialData.leaveRequests);
  const [automations, setAutomations] = useState<AutomationItem[]>(initialData.automations);
  const [numbers, setNumbers] = useState<StaffNumbers>(initialData.numbers);
  const [sharedReports, setSharedReports] = useState<StaffSharedReport[]>(
    initialData.sharedReports ?? [],
  );

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Compose state
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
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

  // External recipients & CSV state
  const [externalRecipients, setExternalRecipients] = useState<ParsedRecipient[]>([]);
  const [csvStats, setCsvStats] = useState<{
    totalRows: number;
    validCount: number;
    duplicateCount: number;
    invalidCount: number;
    invalidSamples: Array<{ row: number; value: string; reason: string }>;
  } | null>(null);
  const [manualEmail, setManualEmail] = useState("");
  const [manualName, setManualName] = useState("");
  const [manualCompany, setManualCompany] = useState("");
  const [manualImportant, setManualImportant] = useState(false);

  // Internal colleague selection
  const [selectedColleagues, setSelectedColleagues] = useState<string[]>([]);

  const [generating, setGenerating] = useState(false);
  const [savingMail, setSavingMail] = useState(false);

  // My Mails detail & resubmit state
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [selectedMail, setSelectedMail] = useState<MailDetailItem | null>(null);
  const [loadingMailDetail, setLoadingMailDetail] = useState(false);
  const [editSubject, setEditSubject] = useState("");
  const [editBody, setEditBody] = useState("");
  const [resubmitNote, setResubmitNote] = useState("");
  const [updatingMail, setUpdatingMail] = useState(false);

  // Leave request state
  const [leaveStart, setLeaveStart] = useState("");
  const [leaveEnd, setLeaveEnd] = useState("");
  const [leaveReason, setLeaveReason] = useState("");
  const [submittingLeave, setSubmittingLeave] = useState(false);

  // Automation state
  const [autoType, setAutoType] = useState<
    "FOLLOW_UP_NO_REPLY" | "INVOICE_REMINDER_SERIES" | "MEETING_REMINDER"
  >("FOLLOW_UP_NO_REPLY");
  const [autoName, setAutoName] = useState("");
  const [autoRecipientEmail, setAutoRecipientEmail] = useState("");
  const [autoRecipientName, setAutoRecipientName] = useState("");
  const [autoRecipientCompany, setAutoRecipientCompany] = useState("");
  const [autoDaysAfter, setAutoDaysAfter] = useState(3);
  const [autoSubjectHint, setAutoSubjectHint] = useState("");
  const [autoInvoiceStage, setAutoInvoiceStage] = useState<"friendly" | "firm" | "final">(
    "friendly",
  );
  const [autoInvoiceNumber, setAutoInvoiceNumber] = useState("");
  const [autoInvoiceAmount, setAutoInvoiceAmount] = useState("");
  const [autoMeetingTitle, setAutoMeetingTitle] = useState("");
  const [autoMeetingTime, setAutoMeetingTime] = useState("");
  const [autoRunNow, setAutoRunNow] = useState(true);
  const [creatingAuto, setCreatingAuto] = useState(false);
  const [triggeringAutoId, setTriggeringAutoId] = useState<string | null>(null);

  async function refreshWorkspace() {
    const res = await fetch("/api/staff/workspace", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as StaffWorkspaceInitialData;
      setMails(data.mails);
      setLeaveRequests(data.leaveRequests);
      setAutomations(data.automations);
      setNumbers(data.numbers);
      setSharedReports(data.sharedReports ?? []);
    }
  }

  function handleSelectTemplate(templateId: string) {
    setSelectedTemplateId(templateId);
    const tpl = initialData.templates.find((t) => t.id === templateId);
    if (!tpl) return;
    setScope(tpl.scope);
    setMailType(tpl.type);
    setSubject(tpl.subject);
    setBody(tpl.body);
    setNotice(`Loaded company template "${tpl.name}".`);
  }

  async function handleCsvUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError("");
    const text = await file.text();
    const parsed = parseRecipientsCsv(text);
    setExternalRecipients(parsed.recipients);
    setCsvStats({
      totalRows: parsed.totalRows,
      validCount: parsed.validCount,
      duplicateCount: parsed.duplicateCount,
      invalidCount: parsed.invalidCount,
      invalidSamples: parsed.invalidSamples,
    });
    setNotice(
      `CSV processed: ${parsed.validCount} valid recipient(s), ${parsed.duplicateCount} duplicate(s) removed, ${parsed.invalidCount} invalid row(s).`,
    );
  }

  function handleAddManualRecipient() {
    const email = manualEmail.trim().toLowerCase();
    if (!email || !email.includes("@")) {
      setError("Enter a valid recipient email.");
      return;
    }
    if (externalRecipients.some((r) => r.email === email)) {
      setError("That email is already in your recipient list.");
      return;
    }
    setError("");
    setExternalRecipients((prev) => [
      ...prev,
      {
        email,
        name: manualName.trim() || undefined,
        company: manualCompany.trim() || undefined,
        ...(manualImportant ? { isImportant: true } : {}),
      },
    ]);
    setManualEmail("");
    setManualName("");
    setManualCompany("");
    setManualImportant(false);
  }

  async function handleGenerateMail() {
    setError("");
    setNotice("");
    if (!purpose.trim()) {
      setError("Enter a purpose before generating mail.");
      return;
    }
    setGenerating(true);
    try {
      const res = await fetch("/api/staff/generate", {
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
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to generate mail.");
        return;
      }
      setSubject(data.subject);
      setBody(data.body);
      setNotice(
        data.source === "gemini"
          ? "Gemini generated a tailored IT mail draft. Review the details before sending."
          : data.source === "anthropic"
            ? "Anthropic generated a tailored mail draft. Review the details before sending."
            : "AI services were unavailable; a validated IT template draft was created. Review every detail before sending.",
      );
    } catch {
      setError("Network error while generating mail.");
    } finally {
      setGenerating(false);
    }
  }

  function getResolvedRecipients(): ParsedRecipient[] {
    if (scope === "EXTERNAL") {
      return externalRecipients;
    }
    return initialData.colleagues
      .filter((c) => selectedColleagues.includes(c.email))
      .map((c) => ({ email: c.email, name: c.name, company: companyName }));
  }

  async function handleSaveOrSubmitCompose(action: "SAVE_DRAFT" | "SUBMIT") {
    setError("");
    setNotice("");
    const recipients = getResolvedRecipients();
    setSavingMail(true);
    try {
      const endpoint = editingDraftId ? `/api/staff/mails/${editingDraftId}` : "/api/staff/mails";
      const method = editingDraftId ? "PATCH" : "POST";
      const mappedAction = editingDraftId
        ? action === "SUBMIT"
          ? "RESUBMIT"
          : "SAVE_DRAFT"
        : action;

      const res = await fetch(endpoint, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: mappedAction,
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
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to save mail.");
        return;
      }

      setEditingDraftId(null);
      setPurpose("");
      setRecipientCompany("");
      setContactName("");
      setKeyPoints("");
      setSubject("");
      setBody("");
      setExternalRecipients([]);
      setCsvStats(null);
      setSelectedColleagues([]);

      await refreshWorkspace();
      if (action === "SUBMIT" && data.mail?.id) {
        router.push(`/mails/${data.mail.id}`);
        router.refresh();
        return;
      }
      setActiveTab("mails");
      setNotice(
        action === "SAVE_DRAFT"
          ? "Draft saved (version recorded)."
          : scope === "INTERNAL"
            ? "Internal mail sent directly."
            : "External mail submitted to your manager for approval.",
      );
    } catch {
      setError("Network error saving mail.");
    } finally {
      setSavingMail(false);
    }
  }

  async function handleOpenMailDetail(mailId: string) {
    setError("");
    setLoadingMailDetail(true);
    try {
      const res = await fetch(`/api/staff/mails/${mailId}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to load mail details.");
        return;
      }
      setSelectedMail(data.mail);
      setEditSubject(data.mail.subject);
      setEditBody(data.mail.body);
      setResubmitNote("");
    } catch {
      setError("Network error loading mail details.");
    } finally {
      setLoadingMailDetail(false);
    }
  }

  async function handleUpdateOrResubmitDetail(action: "SAVE_DRAFT" | "RESUBMIT") {
    if (!selectedMail) return;
    setError("");
    setNotice("");
    setUpdatingMail(true);
    try {
      const res = await fetch(`/api/staff/mails/${selectedMail.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          subject: editSubject,
          body: editBody,
          note: resubmitNote.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to update mail.");
        return;
      }
      await Promise.all([refreshWorkspace(), handleOpenMailDetail(selectedMail.id)]);
      setNotice(
        action === "RESUBMIT"
          ? `Resubmitted to manager (v${data.versionNumber}).`
          : `Saved new draft version (v${data.versionNumber}).`,
      );
    } catch {
      setError("Network error updating mail.");
    } finally {
      setUpdatingMail(false);
    }
  }

  async function handleSubmitLeaveRequest(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    setSubmittingLeave(true);
    try {
      const res = await fetch("/api/staff/leave-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          startDate: leaveStart,
          endDate: leaveEnd,
          reason: leaveReason,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to submit leave request.");
        return;
      }
      setLeaveStart("");
      setLeaveEnd("");
      setLeaveReason("");
      await refreshWorkspace();
      setNotice("Leave request submitted and polite internal mail sent to Manager and HR.");
    } catch {
      setError("Network error submitting leave request.");
    } finally {
      setSubmittingLeave(false);
    }
  }

  async function handleCreateAutomation(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    setCreatingAuto(true);
    try {
      const base = {
        name: autoName,
        recipientEmail: autoRecipientEmail,
        recipientName: autoRecipientName,
        recipientCompany: autoRecipientCompany,
        runNow: autoRunNow,
      };
      const payload =
        autoType === "FOLLOW_UP_NO_REPLY"
          ? {
              ...base,
              triggerType: "FOLLOW_UP_NO_REPLY" as const,
              daysAfter: Number(autoDaysAfter),
              subjectHint: autoSubjectHint,
            }
          : autoType === "INVOICE_REMINDER_SERIES"
            ? {
                ...base,
                triggerType: "INVOICE_REMINDER_SERIES" as const,
                stage: autoInvoiceStage,
                invoiceNumber: autoInvoiceNumber,
                amount: autoInvoiceAmount,
              }
            : {
                ...base,
                triggerType: "MEETING_REMINDER" as const,
                meetingTitle: autoMeetingTitle,
                meetingTime: autoMeetingTime,
              };

      const res = await fetch("/api/staff/automations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to create automation.");
        return;
      }
      setAutoName("");
      setAutoRecipientEmail("");
      setAutoRecipientName("");
      setAutoRecipientCompany("");
      setAutoSubjectHint("");
      setAutoInvoiceNumber("");
      setAutoInvoiceAmount("");
      setAutoMeetingTitle("");
      setAutoMeetingTime("");
      await refreshWorkspace();
      setNotice(
        data.stopped
          ? `Follow-up automation saved as stopped: ${data.stoppedReason || "recipient has already replied."}`
          : data.mail
            ? "Automation saved and mail submitted to manager for approval."
            : "Automation scheduled via background job queue.",
      );
    } catch {
      setError("Network error creating automation.");
    } finally {
      setCreatingAuto(false);
    }
  }

  async function handleTriggerAutomation(
    automationId: string,
    stage?: "friendly" | "firm" | "final",
  ) {
    setError("");
    setNotice("");
    setTriggeringAutoId(automationId);
    try {
      const res = await fetch(`/api/staff/automations/${automationId}/trigger`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(stage ? { stage } : {}),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.stopped) {
          await refreshWorkspace();
        }
        setError(data.error || "Unable to trigger automation.");
        return;
      }
      await refreshWorkspace();
      setNotice(`Automation created "${data.mail.subject}" and submitted it for manager approval.`);
    } catch {
      setError("Network error triggering automation.");
    } finally {
      setTriggeringAutoId(null);
    }
  }

  const filteredMails =
    statusFilter === "ALL" ? mails : mails.filter((m) => m.status === statusFilter);

  const selectedRule = initialData.mailTypeRules.find((r) => r.type === mailType);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Staff Mail Workspace</h1>
        <p className="text-sm ic-muted">
          Compose AI-assisted or template mails, manage 1,000+ CSV recipients, submit external mails
          for manager approval, request leave, and track your own metrics.
        </p>
      </div>

      <CompanyAnnouncementsBanner />

      {/* Accessible Tablist */}
      <div className="ic-tablist" role="tablist" aria-label="Staff workspace sections">
        {(
          [
            { id: "compose", label: "Compose" },
            { id: "mails", label: `My mails (${mails.length})` },
            { id: "leave", label: `Leave requests (${leaveRequests.length})` },
            { id: "automations", label: `Automations (${automations.length})` },
            { id: "numbers", label: "My numbers" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            id={`staff-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className="ic-tab"
            data-testid={`tab-${tab.id}`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--danger)] p-3 text-sm font-medium text-[var(--danger)]"
          data-testid="staff-error"
        >
          {error}
        </div>
      ) : null}

      {notice ? (
        <div
          role="status"
          className="rounded-lg border border-[var(--border-default)] ic-subtle p-3 text-sm"
          data-testid="staff-notice"
        >
          {notice}
        </div>
      ) : null}

      {/* TAB 1: COMPOSE */}
      <section role="tabpanel" aria-labelledby="staff-tab-compose" hidden={activeTab !== "compose"}>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 ic-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold">
                {editingDraftId ? "Edit draft" : "Compose new mail"}
              </h2>
              {editingDraftId ? (
                <button
                  type="button"
                  onClick={() => {
                    setEditingDraftId(null);
                    setSubject("");
                    setBody("");
                  }}
                  className="text-xs underline ic-muted"
                >
                  Cancel editing draft
                </button>
              ) : null}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="flex flex-col gap-1">
                <label htmlFor="compose-template" className="text-sm font-semibold">
                  Start from company template
                </label>
                <select
                  id="compose-template"
                  value={selectedTemplateId}
                  onChange={(e) => handleSelectTemplate(e.target.value)}
                  className="ic-input"
                  data-testid="compose-template-select"
                >
                  <option value="">
                    {initialData.templates.length === 0
                      ? "No company templates yet"
                      : "Blank (custom prompt)"}
                  </option>
                  {initialData.templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.type})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="compose-scope" className="text-sm font-semibold">
                  Mail scope
                </label>
                <select
                  id="compose-scope"
                  value={scope}
                  onChange={(e) => setScope(e.target.value as "INTERNAL" | "EXTERNAL")}
                  className="ic-input"
                  data-testid="compose-scope"
                >
                  <option value="EXTERNAL">EXTERNAL (Manager approval)</option>
                  <option value="INTERNAL">INTERNAL (Direct inside {companyName})</option>
                </select>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="compose-type" className="text-sm font-semibold">
                  Mail type
                </label>
                <select
                  id="compose-type"
                  value={mailType}
                  onChange={(e) => setMailType(e.target.value)}
                  className="ic-input"
                  data-testid="compose-type"
                >
                  {initialData.mailTypeRules.map((r) => (
                    <option key={r.id} value={r.type}>
                      {r.type} ({r.level === "HR" ? "HR escalation" : "Manager"})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {scope === "EXTERNAL" && selectedRule?.level === "HR" ? (
              <p className="text-xs rounded border border-[var(--warning)] p-2.5">
                Note: <strong>{selectedRule.type}</strong> is marked HR-level. After you submit to
                your manager, your manager must escalate it to HR for final approval.
              </p>
            ) : null}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <label htmlFor="compose-purpose" className="text-sm font-semibold">
                  Purpose
                </label>
                <input
                  id="compose-purpose"
                  type="text"
                  list="it-purpose-presets"
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  placeholder="e.g. Q4 Enterprise Rollout"
                  className="ic-input"
                  data-testid="compose-purpose"
                />
                <datalist id="it-purpose-presets">
                  {IT_PURPOSES.map((preset) => (
                    <option key={preset} value={preset} />
                  ))}
                </datalist>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="compose-tone" className="text-sm font-semibold">
                  Tone
                </label>
                <select
                  id="compose-tone"
                  value={tone}
                  onChange={(e) => setTone(e.target.value)}
                  className="ic-input"
                  data-testid="compose-tone"
                >
                  {MAIL_TONES.map((preset) => (
                    <option key={preset} value={preset}>
                      {preset}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="compose-format" className="text-sm font-semibold">
                  Format
                </label>
                <select
                  id="compose-format"
                  value={mailFormat}
                  onChange={(e) => setMailFormat(e.target.value)}
                  className="ic-input"
                  data-testid="compose-format"
                >
                  {MAIL_FORMATS.map((preset) => (
                    <option key={preset} value={preset}>
                      {preset}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="compose-length" className="text-sm font-semibold">
                  Length
                </label>
                <select
                  id="compose-length"
                  value={mailLength}
                  onChange={(e) => setMailLength(e.target.value)}
                  className="ic-input"
                  data-testid="compose-length"
                >
                  <option value="Short">Short</option>
                  <option value="Medium">Medium</option>
                  <option value="Detailed">Detailed</option>
                </select>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="compose-industry" className="text-sm font-semibold">
                  Industry
                </label>
                <select
                  id="compose-industry"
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
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="compose-language" className="text-sm font-semibold">
                  Language
                </label>
                <input
                  id="compose-language"
                  type="text"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="ic-input"
                />
              </div>

              <div className="flex flex-col gap-1 sm:col-span-2">
                <label htmlFor="compose-cta" className="text-sm font-semibold">
                  Call to action
                </label>
                <input
                  id="compose-cta"
                  type="text"
                  value={callToAction}
                  onChange={(e) => setCallToAction(e.target.value)}
                  placeholder="e.g. Schedule a call this Friday"
                  className="ic-input"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="compose-company" className="text-sm font-semibold">
                  Recipient company
                </label>
                <input
                  id="compose-company"
                  type="text"
                  value={recipientCompany}
                  onChange={(e) => setRecipientCompany(e.target.value)}
                  placeholder="e.g. Acme Corp"
                  className="ic-input"
                  data-testid="compose-recipient-company"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="compose-contact" className="text-sm font-semibold">
                  Contact name
                </label>
                <input
                  id="compose-contact"
                  type="text"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="e.g. Maya Patel"
                  className="ic-input"
                  data-testid="compose-contact"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="compose-keypoints" className="text-sm font-semibold">
                Key points
              </label>
              <textarea
                id="compose-keypoints"
                rows={3}
                value={keyPoints}
                onChange={(e) => setKeyPoints(e.target.value)}
                placeholder="- Launch timeline&#10;- Pricing tier options&#10;- Kickoff call slots"
                className="ic-input"
                data-testid="compose-keypoints"
              />
            </div>

            <div>
              <button
                type="button"
                onClick={handleGenerateMail}
                disabled={generating}
                className="ic-btn ic-btn-secondary"
                data-testid="generate-mail-btn"
              >
                {generating ? "Generating mail…" : "Generate mail"}
              </button>
            </div>

            <hr className="border-[var(--border-default)]" />

            <div className="flex flex-col gap-1">
              <label htmlFor="compose-subject" className="text-sm font-semibold">
                Subject <span aria-hidden="true">*</span>
              </label>
              <input
                id="compose-subject"
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="ic-input"
                data-testid="compose-subject"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="compose-body" className="text-sm font-semibold">
                Mail body <span aria-hidden="true">*</span>
              </label>
              <textarea
                id="compose-body"
                rows={8}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="ic-input"
                data-testid="compose-body"
              />
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <button
                type="button"
                disabled={savingMail}
                onClick={() => handleSaveOrSubmitCompose("SAVE_DRAFT")}
                className="ic-btn ic-btn-secondary"
                data-testid="save-draft-btn"
              >
                {savingMail ? "Saving…" : "Save draft"}
              </button>
              <button
                type="button"
                disabled={savingMail}
                onClick={() => handleSaveOrSubmitCompose("SUBMIT")}
                className="ic-btn ic-btn-primary"
                data-testid="submit-mail-btn"
              >
                {savingMail
                  ? "Submitting…"
                  : scope === "INTERNAL"
                    ? "Send internal mail"
                    : "Submit to manager"}
              </button>
            </div>
          </div>

          {/* Recipients panel */}
          <div className="ic-card p-5 space-y-4 h-fit">
            <h2 className="text-lg font-bold">Recipients</h2>

            {scope === "EXTERNAL" ? (
              <div className="space-y-4">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="csv-upload" className="text-sm font-semibold">
                    Upload CSV (email, name, company)
                  </label>
                  <input
                    id="csv-upload"
                    type="file"
                    accept=".csv,text/csv"
                    onChange={handleCsvUpload}
                    className="ic-input text-sm"
                    data-testid="csv-file-input"
                  />
                </div>

                {csvStats ? (
                  <div
                    className="rounded-lg border border-[var(--border-default)] ic-subtle p-3 text-xs space-y-1"
                    data-testid="csv-stats"
                  >
                    <p className="font-semibold">
                      Valid unique recipients:{" "}
                      <span data-testid="csv-valid-count">{csvStats.validCount}</span>
                    </p>
                    <p className="ic-muted">
                      Rows scanned: {csvStats.totalRows} · Duplicates removed:{" "}
                      <span data-testid="csv-duplicate-count">{csvStats.duplicateCount}</span> ·
                      Invalid skipped:{" "}
                      <span data-testid="csv-invalid-count">{csvStats.invalidCount}</span>
                    </p>
                    {csvStats.invalidSamples.length > 0 ? (
                      <ul className="text-[var(--danger)] list-disc pl-4 pt-1">
                        {csvStats.invalidSamples.slice(0, 3).map((s) => (
                          <li key={s.row}>
                            Row {s.row} ({s.value}): {s.reason}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}

                <div className="space-y-2 border-t border-[var(--border-default)] pt-3">
                  <p className="text-xs font-semibold uppercase ic-muted">Or add recipient</p>
                  <input
                    type="email"
                    placeholder="Email *"
                    aria-label="Manual recipient email"
                    value={manualEmail}
                    onChange={(e) => setManualEmail(e.target.value)}
                    className="ic-input text-sm"
                    data-testid="manual-recipient-email"
                  />
                  <input
                    type="text"
                    placeholder="Name (optional)"
                    aria-label="Manual recipient name"
                    value={manualName}
                    onChange={(e) => setManualName(e.target.value)}
                    className="ic-input text-sm"
                  />
                  <input
                    type="text"
                    placeholder="Company (optional)"
                    aria-label="Manual recipient company"
                    value={manualCompany}
                    onChange={(e) => setManualCompany(e.target.value)}
                    className="ic-input text-sm"
                  />
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={manualImportant}
                      onChange={(e) => setManualImportant(e.target.checked)}
                      data-testid="manual-recipient-important"
                    />
                    <span>Important customer (alert manager on rejection/angry reply)</span>
                  </label>
                  <button
                    type="button"
                    onClick={handleAddManualRecipient}
                    className="ic-btn-sm ic-btn-secondary w-full text-xs"
                    data-testid="add-manual-recipient-btn"
                  >
                    Add recipient
                  </button>
                </div>

                <div className="space-y-1.5 border-t border-[var(--border-default)] pt-3">
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span data-testid="recipient-count-label">
                      Total valid recipients: {externalRecipients.length}
                    </span>
                    {externalRecipients.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          setExternalRecipients([]);
                          setCsvStats(null);
                        }}
                        className="underline ic-muted"
                      >
                        Clear
                      </button>
                    ) : null}
                  </div>

                  {externalRecipients.length === 0 ? (
                    <p className="text-xs ic-muted">No recipients added yet.</p>
                  ) : (
                    <ul className="text-xs space-y-1 max-h-56 overflow-auto">
                      {externalRecipients.slice(0, 15).map((r) => (
                        <li
                          key={r.email}
                          className="rounded px-2 py-1 ic-subtle border border-[var(--border-default)] truncate"
                        >
                          {r.email}
                          {r.name ? ` · ${r.name}` : ""}
                          {r.company ? ` (${r.company})` : ""}
                          {r.isImportant ? " ★ Important" : ""}
                        </li>
                      ))}
                      {externalRecipients.length > 15 ? (
                        <li className="ic-muted italic pt-1">
                          …and {externalRecipients.length - 15} more recipient(s)
                        </li>
                      ) : null}
                    </ul>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-xs ic-muted">
                  Select colleagues inside {companyName} (sent directly):
                </p>
                {initialData.colleagues
                  .filter((c) => c.email !== userEmail)
                  .map((c) => {
                    const checked = selectedColleagues.includes(c.email);
                    return (
                      <label
                        key={c.id}
                        className="flex items-center gap-2 rounded border border-[var(--border-default)] p-2 text-sm cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedColleagues((prev) => [...prev, c.email]);
                            } else {
                              setSelectedColleagues((prev) =>
                                prev.filter((item) => item !== c.email),
                              );
                            }
                          }}
                        />
                        <span>
                          {c.name} <span className="text-xs ic-muted">({c.role})</span>
                        </span>
                      </label>
                    );
                  })}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* TAB 2: MY MAILS */}
      <section role="tabpanel" aria-labelledby="staff-tab-mails" hidden={activeTab !== "mails"}>
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="my-mails-heading" className="text-lg font-bold">
              My mails
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="mail-status-filter" className="text-xs font-semibold ic-muted">
                Filter:
              </label>
              <select
                id="mail-status-filter"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="ic-input w-auto min-h-[40px] py-1.5 text-sm"
                data-testid="mail-status-filter"
              >
                <option value="ALL">All statuses</option>
                <option value="DRAFT">Draft</option>
                <option value="WAITING_MANAGER">Waiting Manager</option>
                <option value="CHANGES_REQUESTED">Changes Requested</option>
                <option value="WAITING_HR">Waiting HR</option>
                <option value="APPROVED">Approved</option>
                <option value="QUEUED">Queued</option>
                <option value="SENT">Sent</option>
                <option value="FAILED">Failed / Held Back</option>
                <option value="REJECTED">Rejected</option>
              </select>
              <button
                type="button"
                onClick={() => void refreshWorkspace()}
                className="ic-btn-sm ic-btn-secondary text-xs"
                data-testid="refresh-mails-btn"
              >
                Refresh
              </button>
            </div>
          </div>

          {filteredMails.length === 0 ? (
            <div className="ic-card p-6 text-center ic-muted text-sm">
              No mails match this filter yet.
            </div>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="my-mails-heading"
              className="ic-table-wrapper"
            >
              <table className="ic-table" data-testid="my-mails-table">
                <thead>
                  <tr>
                    <th>Subject</th>
                    <th>Scope / Type</th>
                    <th>Recipients</th>
                    <th>Status</th>
                    <th>Versions / Notes</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredMails.map((m) => (
                    <tr key={m.id} data-testid={`mail-row-${m.id}`}>
                      <th>
                        <div>
                          <p className="font-semibold">{m.subject}</p>
                          {m.notSentReason ? (
                            <p
                              className="text-xs text-[var(--danger)] truncate max-w-xs"
                              data-testid={`mail-reason-${m.id}`}
                            >
                              {m.notSentReason}
                            </p>
                          ) : null}
                          {m.latestNote ? (
                            <p className="text-xs text-[var(--warning)] truncate max-w-xs">
                              Note ({m.latestNote.author.name}): {m.latestNote.text}
                            </p>
                          ) : null}
                        </div>
                      </th>
                      <td data-label="Scope / Type" className="text-xs">
                        {m.scope} · {m.type}
                      </td>
                      <td data-label="Recipients">{m.recipientCount}</td>
                      <td data-label="Status">
                        <span
                          className="text-xs font-semibold px-2 py-0.5 rounded-full ic-subtle border border-[var(--border-default)]"
                          data-testid={`mail-status-${m.id}`}
                        >
                          {m.status}
                        </span>
                      </td>
                      <td data-label="Versions / Notes" className="text-xs ic-muted">
                        v{m._count.versions} · {m._count.notes} note(s) · {m._count.replies ?? 0}{" "}
                        reply(ies)
                      </td>
                      <td data-label="Action">
                        <div className="flex flex-wrap gap-1.5">
                          <Link
                            href={`/mails/${m.id}`}
                            className="ic-btn-sm ic-btn-secondary text-xs"
                            data-testid={`open-mail-page-${m.id}`}
                          >
                            Mail page
                          </Link>
                          <button
                            type="button"
                            onClick={() => void handleOpenMailDetail(m.id)}
                            className="ic-btn-sm ic-btn-secondary text-xs"
                            data-testid={`open-mail-${m.id}`}
                          >
                            Inspect / Edit
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Mail Detail / Note Thread / Version History / Resubmit */}
          {loadingMailDetail ? (
            <div className="ic-card p-5 text-sm ic-muted">Loading mail details…</div>
          ) : selectedMail ? (
            <div className="ic-card p-5 space-y-5" data-testid="mail-detail-panel">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-lg font-bold">{selectedMail.subject}</h3>
                  <p className="text-xs ic-muted">
                    Status: <strong data-testid="detail-mail-status">{selectedMail.status}</strong>{" "}
                    · {selectedMail.scope} · {selectedMail.type} · {selectedMail.recipientCount}{" "}
                    recipient(s)
                  </p>
                  {selectedMail.notSentReason ? (
                    <p
                      className="text-xs font-semibold text-[var(--danger)] pt-1"
                      data-testid="detail-not-sent-reason"
                    >
                      Delivery notice: {selectedMail.notSentReason}
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link
                    href={`/mails/${selectedMail.id}`}
                    className="ic-btn-sm ic-btn-primary text-xs"
                    data-testid="detail-open-mail-page"
                  >
                    Open mail page &amp; replies
                  </Link>
                  <button
                    type="button"
                    onClick={() => setSelectedMail(null)}
                    className="ic-btn-sm ic-btn-secondary text-xs"
                  >
                    Close
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Note Thread */}
                <div className="space-y-2">
                  <h4 className="text-sm font-bold">Note thread</h4>
                  {selectedMail.notes.length === 0 ? (
                    <p className="text-xs ic-muted">No reviewer or reply notes yet.</p>
                  ) : (
                    <ul className="space-y-2" data-testid="mail-note-thread">
                      {selectedMail.notes.map((n) => (
                        <li
                          key={n.id}
                          className="rounded-lg border border-[var(--border-default)] ic-subtle p-3 text-xs space-y-1"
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

                {/* Version History */}
                <div className="space-y-2">
                  <h4 className="text-sm font-bold">
                    Version history ({selectedMail.versions.length})
                  </h4>
                  <ul
                    className="space-y-2 max-h-60 overflow-auto"
                    data-testid="mail-version-history"
                  >
                    {selectedMail.versions.map((v) => (
                      <li
                        key={v.id}
                        className="rounded-lg border border-[var(--border-default)] p-3 text-xs space-y-1"
                      >
                        <p className="font-semibold">
                          v{v.versionNumber} · {v.editedBy.name} ·{" "}
                          <span className="ic-muted">{formatDateTime(v.createdAt)}</span>
                        </p>
                        <p className="font-medium">Subject: {v.subject}</p>
                        <p className="ic-muted whitespace-pre-wrap">{v.body}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Recipient delivery statuses (first 50) */}
              {selectedMail.recipients.length > 0 ? (
                <div className="space-y-2 border-t border-[var(--border-default)] pt-4">
                  <h4 className="text-sm font-bold">
                    Recipient delivery status (showing {selectedMail.recipients.length} of{" "}
                    {selectedMail.recipientCount})
                  </h4>
                  <ul
                    className="space-y-1 max-h-48 overflow-auto text-xs"
                    data-testid="detail-recipient-statuses"
                  >
                    {selectedMail.recipients.map((r) => (
                      <li
                        key={r.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--border-default)] px-2.5 py-1.5"
                      >
                        <span className="font-mono">{r.email}</span>
                        <span className="flex items-center gap-2">
                          <span className="font-semibold px-2 py-0.5 rounded ic-subtle border border-[var(--border-default)]">
                            {r.deliveryStatus}
                          </span>
                          {r.notSentReason ? (
                            <span className="text-[var(--danger)]">{r.notSentReason}</span>
                          ) : null}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {/* Edit & Resubmit when DRAFT, CHANGES_REQUESTED, or REJECTED */}
              {selectedMail.status === "DRAFT" ||
              selectedMail.status === "CHANGES_REQUESTED" ||
              selectedMail.status === "REJECTED" ? (
                <div
                  className="border-t border-[var(--border-default)] pt-4 space-y-3"
                  data-testid="edit-resubmit-box"
                >
                  <h4 className="text-sm font-bold">Edit &amp; Resubmit</h4>

                  <div className="flex flex-col gap-1">
                    <label htmlFor="detail-edit-subject" className="text-xs font-semibold">
                      Subject
                    </label>
                    <input
                      id="detail-edit-subject"
                      type="text"
                      value={editSubject}
                      onChange={(e) => setEditSubject(e.target.value)}
                      className="ic-input text-sm"
                      data-testid="detail-edit-subject"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label htmlFor="detail-edit-body" className="text-xs font-semibold">
                      Body
                    </label>
                    <textarea
                      id="detail-edit-body"
                      rows={5}
                      value={editBody}
                      onChange={(e) => setEditBody(e.target.value)}
                      className="ic-input text-sm"
                      data-testid="detail-edit-body"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label htmlFor="detail-resubmit-note" className="text-xs font-semibold">
                      Note to manager (optional)
                    </label>
                    <input
                      id="detail-resubmit-note"
                      type="text"
                      value={resubmitNote}
                      onChange={(e) => setResubmitNote(e.target.value)}
                      placeholder="Addressed your feedback on pricing and subject line."
                      className="ic-input text-sm"
                      data-testid="detail-resubmit-note"
                    />
                  </div>

                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      disabled={updatingMail}
                      onClick={() => void handleUpdateOrResubmitDetail("SAVE_DRAFT")}
                      className="ic-btn-sm ic-btn-secondary text-xs"
                      data-testid="detail-save-version-btn"
                    >
                      Save new version
                    </button>
                    <button
                      type="button"
                      disabled={updatingMail}
                      onClick={() => void handleUpdateOrResubmitDetail("RESUBMIT")}
                      className="ic-btn-sm ic-btn-primary text-xs"
                      data-testid="detail-resubmit-btn"
                    >
                      {updatingMail ? "Submitting…" : "Resubmit to manager"}
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      {/* TAB 3: LEAVE REQUESTS */}
      <section role="tabpanel" aria-labelledby="staff-tab-leave" hidden={activeTab !== "leave"}>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="ic-card p-5 space-y-4">
            <h2 className="text-lg font-bold">Request leave (Internal mail)</h2>
            <p className="text-xs ic-muted">
              Generates a polite leave request mail and sends it directly to your company&apos;s
              Manager and HR team.
            </p>

            <form onSubmit={handleSubmitLeaveRequest} className="space-y-3">
              <div className="flex flex-col gap-1">
                <label htmlFor="leave-start" className="text-sm font-semibold">
                  Start date <span aria-hidden="true">*</span>
                </label>
                <input
                  id="leave-start"
                  type="date"
                  required
                  value={leaveStart}
                  onChange={(e) => setLeaveStart(e.target.value)}
                  className="ic-input"
                  data-testid="leave-start-date"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="leave-end" className="text-sm font-semibold">
                  End date <span aria-hidden="true">*</span>
                </label>
                <input
                  id="leave-end"
                  type="date"
                  required
                  value={leaveEnd}
                  onChange={(e) => setLeaveEnd(e.target.value)}
                  className="ic-input"
                  data-testid="leave-end-date"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="leave-reason" className="text-sm font-semibold">
                  Reason <span aria-hidden="true">*</span>
                </label>
                <textarea
                  id="leave-reason"
                  rows={3}
                  required
                  value={leaveReason}
                  onChange={(e) => setLeaveReason(e.target.value)}
                  placeholder="Family travel / medical appointment"
                  className="ic-input"
                  data-testid="leave-reason"
                />
              </div>

              <button
                type="submit"
                disabled={submittingLeave}
                className="ic-btn ic-btn-primary w-full"
                data-testid="leave-submit-btn"
              >
                {submittingLeave ? "Sending request…" : "Generate & send leave mail"}
              </button>
            </form>
          </div>

          <div className="lg:col-span-2 space-y-3">
            <h2 id="leave-table-heading" className="text-lg font-bold">
              My leave requests ({leaveRequests.length})
            </h2>
            {leaveRequests.length === 0 ? (
              <div className="ic-card p-6 text-center ic-muted text-sm">
                You have not filed any leave requests yet.
              </div>
            ) : (
              <div
                tabIndex={0}
                role="region"
                aria-labelledby="leave-table-heading"
                className="ic-table-wrapper"
              >
                <table className="ic-table" data-testid="leave-requests-table">
                  <thead>
                    <tr>
                      <th>Dates</th>
                      <th>Reason</th>
                      <th>Status</th>
                      <th>Decision note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaveRequests.map((lr) => (
                      <tr key={lr.id}>
                        <th>
                          {lr.startDate.slice(0, 10)} → {lr.endDate.slice(0, 10)}
                        </th>
                        <td data-label="Reason">{lr.reason}</td>
                        <td data-label="Status">
                          <span className="text-xs font-semibold px-2 py-0.5 rounded-full ic-subtle border border-[var(--border-default)]">
                            {lr.status}
                          </span>
                        </td>
                        <td data-label="Decision note" className="text-xs ic-muted">
                          {lr.decisionNote || "Pending review"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* TAB 4: AUTOMATIONS */}
      <section
        role="tabpanel"
        aria-labelledby="staff-tab-automations"
        hidden={activeTab !== "automations"}
      >
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="ic-card p-5 space-y-4">
            <h2 className="text-lg font-bold">Create staff automation</h2>
            <p className="text-xs ic-muted">
              Every mail generated by an automation enters your normal manager approval workflow.
            </p>

            <form onSubmit={handleCreateAutomation} className="space-y-3">
              <div className="flex flex-col gap-1">
                <label htmlFor="auto-type" className="text-sm font-semibold">
                  Automation type
                </label>
                <select
                  id="auto-type"
                  value={autoType}
                  onChange={(e) =>
                    setAutoType(
                      e.target.value as
                        "FOLLOW_UP_NO_REPLY" | "INVOICE_REMINDER_SERIES" | "MEETING_REMINDER",
                    )
                  }
                  className="ic-input"
                  data-testid="auto-type-select"
                >
                  <option value="FOLLOW_UP_NO_REPLY">Follow-up if no reply after N days</option>
                  <option value="INVOICE_REMINDER_SERIES">
                    Invoice reminder series (friendly, firm, final)
                  </option>
                  <option value="MEETING_REMINDER">Meeting reminder</option>
                </select>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="auto-name" className="text-sm font-semibold">
                  Automation name <span aria-hidden="true">*</span>
                </label>
                <input
                  id="auto-name"
                  type="text"
                  required
                  value={autoName}
                  onChange={(e) => setAutoName(e.target.value)}
                  placeholder="e.g. Acme Proposal Follow-up"
                  className="ic-input"
                  data-testid="auto-name"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="auto-email" className="text-sm font-semibold">
                  Recipient email <span aria-hidden="true">*</span>
                </label>
                <input
                  id="auto-email"
                  type="email"
                  required
                  value={autoRecipientEmail}
                  onChange={(e) => setAutoRecipientEmail(e.target.value)}
                  className="ic-input"
                  data-testid="auto-recipient-email"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Contact name"
                  aria-label="Automation contact name"
                  value={autoRecipientName}
                  onChange={(e) => setAutoRecipientName(e.target.value)}
                  className="ic-input text-sm"
                />
                <input
                  type="text"
                  placeholder="Company"
                  aria-label="Automation recipient company"
                  value={autoRecipientCompany}
                  onChange={(e) => setAutoRecipientCompany(e.target.value)}
                  className="ic-input text-sm"
                />
              </div>

              {autoType === "FOLLOW_UP_NO_REPLY" ? (
                <>
                  <div className="flex flex-col gap-1">
                    <label htmlFor="auto-days" className="text-sm font-semibold">
                      Follow up after N days
                    </label>
                    <input
                      id="auto-days"
                      type="text"
                      inputMode="numeric"
                      pattern="\d+"
                      required
                      value={String(autoDaysAfter)}
                      onChange={(e) => setAutoDaysAfter(Number(e.target.value) || 1)}
                      className="ic-input"
                      data-testid="auto-days-after"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label htmlFor="auto-subject-hint" className="text-sm font-semibold">
                      Original thread / topic <span aria-hidden="true">*</span>
                    </label>
                    <input
                      id="auto-subject-hint"
                      type="text"
                      required
                      value={autoSubjectHint}
                      onChange={(e) => setAutoSubjectHint(e.target.value)}
                      className="ic-input"
                      data-testid="auto-subject-hint"
                    />
                  </div>
                </>
              ) : null}

              {autoType === "INVOICE_REMINDER_SERIES" ? (
                <>
                  <div className="flex flex-col gap-1">
                    <label htmlFor="auto-inv-stage" className="text-sm font-semibold">
                      Reminder stage
                    </label>
                    <select
                      id="auto-inv-stage"
                      value={autoInvoiceStage}
                      onChange={(e) =>
                        setAutoInvoiceStage(e.target.value as "friendly" | "firm" | "final")
                      }
                      className="ic-input"
                      data-testid="auto-invoice-stage"
                    >
                      <option value="friendly">Friendly</option>
                      <option value="firm">Firm</option>
                      <option value="final">Final</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      placeholder="Invoice # *"
                      aria-label="Invoice number"
                      value={autoInvoiceNumber}
                      onChange={(e) => setAutoInvoiceNumber(e.target.value)}
                      className="ic-input text-sm"
                      data-testid="auto-invoice-number"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Amount *"
                      aria-label="Invoice amount"
                      value={autoInvoiceAmount}
                      onChange={(e) => setAutoInvoiceAmount(e.target.value)}
                      className="ic-input text-sm"
                      data-testid="auto-invoice-amount"
                    />
                  </div>
                </>
              ) : null}

              {autoType === "MEETING_REMINDER" ? (
                <>
                  <div className="flex flex-col gap-1">
                    <label htmlFor="auto-meeting-title" className="text-sm font-semibold">
                      Meeting title <span aria-hidden="true">*</span>
                    </label>
                    <input
                      id="auto-meeting-title"
                      type="text"
                      required
                      value={autoMeetingTitle}
                      onChange={(e) => setAutoMeetingTitle(e.target.value)}
                      className="ic-input"
                      data-testid="auto-meeting-title"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label htmlFor="auto-meeting-time" className="text-sm font-semibold">
                      Date &amp; time <span aria-hidden="true">*</span>
                    </label>
                    <input
                      id="auto-meeting-time"
                      type="text"
                      required
                      placeholder="Tomorrow at 10:00 AM IST"
                      value={autoMeetingTime}
                      onChange={(e) => setAutoMeetingTime(e.target.value)}
                      className="ic-input"
                      data-testid="auto-meeting-time"
                    />
                  </div>
                </>
              ) : null}

              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoRunNow}
                  onChange={(e) => setAutoRunNow(e.target.checked)}
                />
                <span>Generate &amp; submit mail for manager approval immediately</span>
              </label>

              <button
                type="submit"
                disabled={creatingAuto}
                className="ic-btn ic-btn-primary w-full"
                data-testid="auto-submit-btn"
              >
                {creatingAuto ? "Creating…" : "Save automation"}
              </button>
            </form>
          </div>

          <div className="lg:col-span-2 space-y-3">
            <h2 className="text-lg font-bold">My automations ({automations.length})</h2>
            {automations.length === 0 ? (
              <div className="ic-card p-6 text-center ic-muted text-sm">
                No automations created yet.
              </div>
            ) : (
              <div className="space-y-3" data-testid="automations-list">
                {automations.map((a) => {
                  const stoppedReason =
                    typeof a.configJson?.stoppedReason === "string"
                      ? a.configJson.stoppedReason
                      : null;
                  return (
                    <div
                      key={a.id}
                      className="ic-card p-4 flex flex-wrap items-center justify-between gap-3"
                      data-testid={`automation-card-${a.id}`}
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold">{a.name}</p>
                          <span
                            className={`text-[11px] font-bold px-2 py-0.5 rounded border ${
                              a.isActive
                                ? "border-[var(--success)] text-[var(--success)]"
                                : "border-[var(--warning)] text-[var(--warning)]"
                            }`}
                            data-testid={`automation-status-${a.id}`}
                          >
                            {a.isActive ? "ACTIVE" : "STOPPED"}
                          </span>
                        </div>
                        <p className="text-xs ic-muted">
                          {a.triggerType} · Recipient: {String(a.configJson?.recipientEmail ?? "—")}
                        </p>
                        {!a.isActive && stoppedReason ? (
                          <p
                            className="text-xs text-[var(--warning)] font-medium"
                            data-testid={`automation-stopped-reason-${a.id}`}
                          >
                            {stoppedReason}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {a.triggerType === "INVOICE_REMINDER_SERIES" ? (
                          (["friendly", "firm", "final"] as const).map((st) => (
                            <button
                              key={st}
                              type="button"
                              disabled={!a.isActive || triggeringAutoId === a.id}
                              onClick={() => void handleTriggerAutomation(a.id, st)}
                              className="ic-btn-sm ic-btn-secondary text-xs"
                            >
                              Send {st}
                            </button>
                          ))
                        ) : (
                          <button
                            type="button"
                            disabled={!a.isActive || triggeringAutoId === a.id}
                            onClick={() => void handleTriggerAutomation(a.id)}
                            className="ic-btn-sm ic-btn-secondary text-xs"
                            data-testid={`automation-run-${a.id}`}
                          >
                            {a.isActive ? "Run now (submit)" : "Stopped (replied)"}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="pt-6 border-t border-[var(--border-default)] space-y-3">
          <h3 className="text-base font-bold">
            Automation Studio (Schedule, CSV, Webhook, Events &amp; Run History)
          </h3>
          <AutomationStudioPanel
            userRole="STAFF"
            templates={initialData.templates}
            mailTypeRules={initialData.mailTypeRules}
            initialAutomations={automations.map((a) => ({
              ...a,
              roleScope: a.roleScope || "STAFF",
              presetKey: a.presetKey ?? null,
              triggerSource: a.triggerSource || "MANUAL",
              eventName: a.eventName ?? null,
              cronExpression: a.cronExpression ?? null,
              nextRunAt: a.nextRunAt ?? null,
              lastRunAt: a.lastRunAt ?? null,
              runs: a.runs ?? [],
            }))}
            onRefreshParent={refreshWorkspace}
          />
        </div>
      </section>

      {/* TAB 5: MY NUMBERS */}
      <section role="tabpanel" aria-labelledby="staff-tab-numbers" hidden={activeTab !== "numbers"}>
        <div className="space-y-4">
          <h2 className="text-lg font-bold">My numbers (your own mails only)</h2>
          <RoleAnalyticsView
            title="Mail performance"
            subtitle="Your delivery and customer outcome funnel"
            testId="staff-advanced-analytics"
            metrics={[
              {
                label: "Submitted",
                value: numbers.submitted,
                testId: "staff-analytics-submitted",
                tone: "warning",
              },
              {
                label: "Approved",
                value: numbers.approved,
                testId: "staff-analytics-approved",
                tone: "success",
              },
              { label: "Sent", value: numbers.sent, testId: "staff-analytics-sent", tone: "brand" },
              {
                label: "Received",
                value: numbers.received,
                testId: "staff-analytics-received",
                tone: "accent",
              },
              {
                label: "Accepted",
                value: numbers.acceptedByCustomers,
                testId: "staff-analytics-accepted",
                tone: "success",
              },
              {
                label: "Rejected",
                value: numbers.rejectedByCustomers,
                testId: "staff-analytics-rejected",
                tone: "danger",
              },
              {
                label: "Drafts",
                value: numbers.drafts,
                testId: "staff-analytics-drafts",
                tone: "accent",
              },
              {
                label: "Customer no reply",
                value: Math.max(
                  0,
                  numbers.sent - numbers.acceptedByCustomers - numbers.rejectedByCustomers,
                ),
                testId: "staff-analytics-no-reply",
                tone: "warning",
              },
            ]}
          />

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4" data-testid="my-numbers-grid">
            {(
              [
                { label: "Drafts", value: numbers.drafts, testId: "num-drafts" },
                { label: "Submitted", value: numbers.submitted, testId: "num-submitted" },
                { label: "Approved", value: numbers.approved, testId: "num-approved" },
                { label: "Rejected", value: numbers.rejected, testId: "num-rejected" },
                { label: "Sent", value: numbers.sent, testId: "num-sent" },
                { label: "Received", value: numbers.received, testId: "num-received" },
                {
                  label: "Accepted by customers",
                  value: numbers.acceptedByCustomers,
                  testId: "num-accepted-customers",
                },
                {
                  label: "Rejected by customers",
                  value: numbers.rejectedByCustomers,
                  testId: "num-rejected-customers",
                },
              ] as const
            ).map((card) => (
              <div key={card.testId} className="ic-card p-4 space-y-1">
                <p className="text-xs ic-muted">{card.label}</p>
                <p className="text-2xl font-bold" data-testid={card.testId}>
                  {card.value}
                </p>
              </div>
            ))}
          </div>

          <div className="ic-card p-5 space-y-2" data-testid="staff-shared-reports-panel">
            <h3 className="font-bold text-sm">Shared HR reports</h3>
            {sharedReports.length === 0 ? (
              <p className="text-xs ic-muted">
                No company-wide HR reports have been shared with staff.
              </p>
            ) : (
              <ul className="space-y-2 text-xs">
                {sharedReports.map((rep) => (
                  <li
                    key={rep.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--border-default)] p-2.5"
                    data-testid={`staff-shared-report-${rep.id}`}
                  >
                    <div>
                      <p className="font-semibold">{rep.title}</p>
                      <p className="ic-muted">Date: {rep.reportDate}</p>
                    </div>
                    <Link
                      href={`/reports/shared/${rep.id}`}
                      className="ic-btn-sm ic-btn-secondary text-xs"
                      data-testid={`staff-open-shared-${rep.id}`}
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
    </div>
  );
}
