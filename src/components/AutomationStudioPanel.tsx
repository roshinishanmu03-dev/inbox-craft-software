"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { parseRecipientsCsv, type ParsedRecipient } from "@/lib/csv";
import { AUTOMATION_PRESETS } from "@/lib/automation-presets";
import { formatDateTime } from "@/lib/format";

export interface StudioAutomationRun {
  id: string;
  triggerSource: string;
  status: string;
  mailId: string | null;
  recipientCount: number;
  summary: string | null;
  startedAt: string;
}

export interface StudioAutomationItem {
  id: string;
  name: string;
  roleScope: string;
  presetKey: string | null;
  triggerType: string;
  triggerSource: string;
  eventName: string | null;
  cronExpression: string | null;
  isActive: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  configJson: Record<string, unknown>;
  createdBy?: { id: string; name: string; role: string };
  template?: { id: string; name: string } | null;
  runs: StudioAutomationRun[];
}

export interface WebhookKeyItem {
  id: string;
  name: string;
  keyPrefix: string;
  isActive: boolean;
  lastUsedAt: string | null;
  createdAt: string;
}

interface StudioProps {
  userRole: "STAFF" | "MANAGER" | "HR";
  templates: Array<{ id: string; name: string; type: string; scope: "INTERNAL" | "EXTERNAL" }>;
  mailTypeRules: Array<{ id: string; type: string; level: "HR" | "MANAGER" }>;
  initialAutomations: StudioAutomationItem[];
  initialWebhookKeys?: WebhookKeyItem[];
  onRefreshParent?: () => Promise<void>;
}

export function AutomationStudioPanel({
  userRole,
  templates,
  mailTypeRules,
  initialAutomations,
  initialWebhookKeys = [],
  onRefreshParent,
}: StudioProps) {
  const router = useRouter();
  const rolePresets = AUTOMATION_PRESETS.filter((p) => p.roleScope === userRole);

  const [automations, setAutomations] = useState<StudioAutomationItem[]>(initialAutomations);
  const [webhookKeys, setWebhookKeys] = useState<WebhookKeyItem[]>(initialWebhookKeys);

  const [presetKey, setPresetKey] = useState(rolePresets[0]?.key || "");
  const [name, setName] = useState(rolePresets[0]?.name || "");
  const [triggerSource, setTriggerSource] = useState<
    "SCHEDULE" | "CSV_UPLOAD" | "WEBHOOK" | "EVENT" | "MANUAL"
  >(rolePresets[0]?.defaultTriggerSource || "SCHEDULE");
  const [cronExpression, setCronExpression] = useState(rolePresets[0]?.defaultCron || "0 9 * * 1");
  const [eventName, setEventName] = useState<"NEW_EMPLOYEE_ADDED" | "LEAVE_APPROVED">(
    rolePresets[0]?.defaultEventName || "NEW_EMPLOYEE_ADDED",
  );
  const [scope, setScope] = useState<"INTERNAL" | "EXTERNAL">(rolePresets[0]?.scope || "EXTERNAL");
  const [mailType, setMailType] = useState(
    rolePresets[0]?.mailType || mailTypeRules[0]?.type || "follow-up",
  );
  const [generationMode, setGenerationMode] = useState<"TEMPLATE" | "AI">("TEMPLATE");
  const [templateId, setTemplateId] = useState("");
  const [targetAudience, setTargetAudience] = useState<
    "ALL_EMPLOYEES" | "MANAGERS" | "HR" | "STAFF" | "CUSTOM_RECIPIENTS"
  >(rolePresets[0]?.defaultTargetAudience || "CUSTOM_RECIPIENTS");
  const [manualEmail, setManualEmail] = useState("");
  const [recipients, setRecipients] = useState<ParsedRecipient[]>([]);
  const [customSubject, setCustomSubject] = useState(rolePresets[0]?.defaultSubject || "");
  const [customBody, setCustomBody] = useState(rolePresets[0]?.defaultBody || "");
  const [runNow, setRunNow] = useState(false);

  const [newKeyName, setNewKeyName] = useState("");
  const [revealedKey, setRevealedKey] = useState<{
    keyPrefix: string;
    signingSecret: string;
  } | null>(null);

  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function applyPreset(key: string) {
    setPresetKey(key);
    const p = rolePresets.find((item) => item.key === key);
    if (!p) return;
    setName(p.name);
    setTriggerSource(p.defaultTriggerSource);
    if (p.defaultCron) setCronExpression(p.defaultCron);
    if (p.defaultEventName) setEventName(p.defaultEventName);
    setScope(p.scope);
    setMailType(p.mailType);
    if (p.defaultTargetAudience) setTargetAudience(p.defaultTargetAudience);
    setCustomSubject(p.defaultSubject);
    setCustomBody(p.defaultBody);
  }

  async function refreshAutomations() {
    const res = await fetch("/api/automations", { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      setAutomations(json.automations || []);
    }
    if (onRefreshParent) {
      await onRefreshParent();
    }
  }

  async function handleCsvUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseRecipientsCsv(text);
    setRecipients(parsed.recipients);
    setTargetAudience("CUSTOM_RECIPIENTS");
    setNotice(`Loaded ${parsed.validCount} recipient(s) from CSV for automation.`);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    setSaving(true);
    try {
      const mergedRecipients = [...recipients];
      const trimmedManual = manualEmail.trim().toLowerCase();
      if (trimmedManual && !mergedRecipients.some((r) => r.email === trimmedManual)) {
        mergedRecipients.push({ email: trimmedManual });
      }

      const res = await fetch("/api/automations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          presetKey: presetKey || undefined,
          triggerSource,
          cronExpression: triggerSource === "SCHEDULE" ? cronExpression : null,
          eventName: triggerSource === "EVENT" ? eventName : null,
          scope,
          mailType,
          generationMode,
          templateId: templateId || null,
          targetAudience,
          recipients: mergedRecipients,
          customSubject,
          customBody,
          runNow,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to create automation.");
        return;
      }
      setManualEmail("");
      setRecipients([]);
      await refreshAutomations();
      if (data.mail?.id) {
        router.push(`/mails/${data.mail.id}`);
        router.refresh();
        return;
      }
      setNotice(
        data.mail
          ? `Automation saved and ran: mail status ${data.mail.status}.`
          : `Automation "${data.automation.name}" saved (${triggerSource}).`,
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(auto: StudioAutomationItem) {
    setError("");
    setBusyId(auto.id);
    try {
      const res = await fetch(`/api/automations/${auto.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !auto.isActive }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to toggle automation.");
        return;
      }
      await refreshAutomations();
      setNotice(`Automation "${auto.name}" turned ${data.automation.isActive ? "ON" : "OFF"}.`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleTriggerNow(auto: StudioAutomationItem) {
    setError("");
    setNotice("");
    setBusyId(auto.id);
    try {
      const res = await fetch(`/api/automations/${auto.id}/trigger`, { method: "POST" });
      const data = await res.json();
      await refreshAutomations();
      if (!res.ok) {
        setError(data.error || "Automation run skipped or failed.");
        return;
      }
      if (data.mail?.id) {
        router.push(`/mails/${data.mail.id}`);
        router.refresh();
        return;
      }
      setNotice(`Run succeeded: mail "${data.mail.subject}" (${data.mail.status}).`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleCreateWebhookKey(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setRevealedKey(null);
    const res = await fetch("/api/hr/webhook-keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newKeyName }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Failed to create webhook API key.");
      return;
    }
    setNewKeyName("");
    setWebhookKeys((prev) => [data.key, ...prev]);
    setRevealedKey({ keyPrefix: data.key.keyPrefix, signingSecret: data.signingSecret });
  }

  async function handleToggleWebhookKey(key: WebhookKeyItem) {
    const res = await fetch(`/api/hr/webhook-keys/${key.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !key.isActive }),
    });
    if (res.ok) {
      const data = await res.json();
      setWebhookKeys((prev) => prev.map((k) => (k.id === key.id ? { ...k, ...data.key } : k)));
    }
  }

  const ruleMatch = mailTypeRules.find((r) => r.type.toLowerCase() === mailType.toLowerCase());
  const approvalPreview =
    scope === "INTERNAL"
      ? "Direct internal send (no approval)"
      : userRole === "STAFF"
        ? ruleMatch?.level === "HR"
          ? "Manager review → Escalate to HR"
          : "Manager approval"
        : userRole === "MANAGER" && ruleMatch?.level === "HR"
          ? "Escalates directly to HR"
          : "Direct send (company rule)";

  return (
    <div className="space-y-6" data-testid="automation-studio-panel">
      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--danger)] p-3 text-sm text-[var(--danger)]"
          data-testid="studio-error"
        >
          {error}
        </div>
      ) : null}

      {notice ? (
        <div
          role="status"
          className="rounded-lg border border-[var(--border-default)] ic-subtle p-3 text-sm"
          data-testid="studio-notice"
        >
          {notice}
        </div>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Universal Builder */}
        <form onSubmit={handleCreate} className="ic-card p-5 space-y-3">
          <h3 className="text-base font-bold">Automation builder ({userRole})</h3>
          <p className="text-xs ic-muted">Approval rule: {approvalPreview}</p>

          <div className="flex flex-col gap-1">
            <label htmlFor={`studio-preset-${userRole}`} className="text-xs font-semibold">
              Ready-made preset
            </label>
            <select
              id={`studio-preset-${userRole}`}
              value={presetKey}
              onChange={(e) => applyPreset(e.target.value)}
              className="ic-input text-xs"
              data-testid="studio-preset-select"
            >
              <option value="">Custom automation</option>
              {rolePresets.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <input
            type="text"
            required
            placeholder="Automation name *"
            aria-label="Automation name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="ic-input text-sm"
            data-testid="studio-name-input"
          />

          <div className="grid grid-cols-2 gap-2">
            <select
              value={triggerSource}
              onChange={(e) =>
                setTriggerSource(
                  e.target.value as "SCHEDULE" | "CSV_UPLOAD" | "WEBHOOK" | "EVENT" | "MANUAL",
                )
              }
              aria-label="Trigger type"
              className="ic-input text-xs"
              data-testid="studio-trigger-select"
            >
              <option value="SCHEDULE">Schedule (cron)</option>
              <option value="CSV_UPLOAD">CSV upload</option>
              <option value="WEBHOOK">Signed webhook</option>
              <option value="EVENT">Company event</option>
              <option value="MANUAL">Manual</option>
            </select>

            <select
              value={generationMode}
              onChange={(e) => setGenerationMode(e.target.value as "TEMPLATE" | "AI")}
              aria-label="Generation mode"
              className="ic-input text-xs"
              data-testid="studio-generation-select"
            >
              <option value="TEMPLATE">Template text</option>
              <option value="AI">AI generation</option>
            </select>
          </div>

          {triggerSource === "SCHEDULE" ? (
            <input
              type="text"
              value={cronExpression}
              onChange={(e) => setCronExpression(e.target.value)}
              placeholder="Cron e.g. 0 9 * * 1"
              aria-label="Cron expression"
              className="ic-input font-mono text-xs"
              data-testid="studio-cron-input"
            />
          ) : null}

          {triggerSource === "EVENT" ? (
            <select
              value={eventName}
              onChange={(e) =>
                setEventName(e.target.value as "NEW_EMPLOYEE_ADDED" | "LEAVE_APPROVED")
              }
              aria-label="Event trigger"
              className="ic-input text-xs"
              data-testid="studio-event-select"
            >
              <option value="NEW_EMPLOYEE_ADDED">New employee added</option>
              <option value="LEAVE_APPROVED">Leave approved</option>
            </select>
          ) : null}

          <div className="grid grid-cols-2 gap-2">
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value as "INTERNAL" | "EXTERNAL")}
              aria-label="Mail scope"
              className="ic-input text-xs"
              data-testid="studio-scope-select"
            >
              <option value="INTERNAL">INTERNAL (direct)</option>
              <option value="EXTERNAL">EXTERNAL (approval rules)</option>
            </select>

            <select
              value={mailType}
              onChange={(e) => setMailType(e.target.value)}
              aria-label="Mail type"
              className="ic-input text-xs"
              data-testid="studio-mail-type-select"
            >
              {mailTypeRules.map((r) => (
                <option key={r.id} value={r.type}>
                  {r.type} ({r.level})
                </option>
              ))}
            </select>
          </div>

          {templates.length > 0 ? (
            <select
              value={templateId}
              onChange={(e) => setTemplateId(e.target.value)}
              aria-label="Company template"
              className="ic-input text-xs"
            >
              <option value="">Default preset / custom copy</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  Template: {t.name}
                </option>
              ))}
            </select>
          ) : null}

          <select
            value={targetAudience}
            onChange={(e) =>
              setTargetAudience(
                e.target.value as
                  "ALL_EMPLOYEES" | "MANAGERS" | "HR" | "STAFF" | "CUSTOM_RECIPIENTS",
              )
            }
            aria-label="Target audience"
            className="ic-input text-xs"
            data-testid="studio-audience-select"
          >
            <option value="CUSTOM_RECIPIENTS">Custom email / CSV / Webhook recipients</option>
            <option value="ALL_EMPLOYEES">All active employees</option>
            <option value="MANAGERS">All managers</option>
            <option value="HR">HR team</option>
            <option value="STAFF">All staff</option>
          </select>

          {targetAudience === "CUSTOM_RECIPIENTS" ? (
            <div className="space-y-2">
              <input
                type="email"
                placeholder="Recipient email (optional for webhook/event)"
                aria-label="Automation recipient email"
                value={manualEmail}
                onChange={(e) => setManualEmail(e.target.value)}
                className="ic-input text-xs"
                data-testid="studio-recipient-email"
              />
              <input
                type="file"
                accept=".csv,text/csv"
                aria-label="Upload recipients CSV"
                onChange={handleCsvUpload}
                className="ic-input text-xs"
                data-testid="studio-csv-input"
              />
              {recipients.length > 0 ? (
                <p className="text-[11px] ic-muted">{recipients.length} CSV recipient(s) loaded.</p>
              ) : null}
            </div>
          ) : null}

          <input
            type="text"
            placeholder="Subject template"
            aria-label="Subject template"
            value={customSubject}
            onChange={(e) => setCustomSubject(e.target.value)}
            className="ic-input text-xs"
            data-testid="studio-subject-input"
          />
          <textarea
            rows={3}
            placeholder="Body template (supports {{name}}, {{company}}, {{event}})"
            aria-label="Body template"
            value={customBody}
            onChange={(e) => setCustomBody(e.target.value)}
            className="ic-input text-xs"
            data-testid="studio-body-input"
          />

          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={runNow}
              onChange={(e) => setRunNow(e.target.checked)}
              data-testid="studio-run-now-checkbox"
            />
            <span>Run immediately on save</span>
          </label>

          <button
            type="submit"
            disabled={saving}
            className="ic-btn ic-btn-primary w-full text-xs"
            data-testid="studio-create-btn"
          >
            {saving ? "Saving…" : "Save automation"}
          </button>
        </form>

        {/* Automation list, On/Off Switch, Next Run Time & Run History */}
        <div className="lg:col-span-2 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold">Configured automations ({automations.length})</h3>
            <button
              type="button"
              onClick={() => void refreshAutomations()}
              className="ic-btn-sm ic-btn-secondary text-xs"
            >
              Refresh
            </button>
          </div>

          {automations.length === 0 ? (
            <div className="ic-card p-6 text-center ic-muted text-sm">
              No automations created yet.
            </div>
          ) : (
            <div className="space-y-3" data-testid="studio-automations-list">
              {automations.map((a) => (
                <div
                  key={a.id}
                  className="ic-card p-4 space-y-3"
                  data-testid={`studio-auto-${a.id}`}
                >
                  {(() => {
                    const runs = a.runs || [];
                    const completed = runs.filter((run) => run.status === "COMPLETED").length;
                    const failed = runs.filter(
                      (run) => run.status === "FAILED" || run.status === "SKIPPED",
                    ).length;
                    const successRate =
                      runs.length > 0 ? Math.round((completed / runs.length) * 100) : 0;
                    return (
                      <div className="grid grid-cols-3 gap-2" data-testid={`studio-health-${a.id}`}>
                        <div className="rounded border border-[var(--border-default)] p-2">
                          <p className="text-[10px] ic-muted">Success rate</p>
                          <p className="text-sm font-bold text-[var(--success)]">{successRate}%</p>
                        </div>
                        <div className="rounded border border-[var(--border-default)] p-2">
                          <p className="text-[10px] ic-muted">Completed</p>
                          <p className="text-sm font-bold">{completed}</p>
                        </div>
                        <div className="rounded border border-[var(--border-default)] p-2">
                          <p className="text-[10px] ic-muted">Failed / skipped</p>
                          <p className="text-sm font-bold text-[var(--danger)]">{failed}</p>
                        </div>
                      </div>
                    );
                  })()}

                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-bold text-sm">{a.name}</p>
                        <span
                          className={`text-[11px] font-bold px-2 py-0.5 rounded border ${
                            a.isActive
                              ? "border-[var(--success)] text-[var(--success)]"
                              : "border-[var(--border-default)] ic-muted"
                          }`}
                          data-testid={`studio-status-${a.id}`}
                        >
                          {a.isActive ? "ON" : "OFF"}
                        </span>
                        <span className="text-[11px] px-2 py-0.5 rounded ic-subtle border border-[var(--border-default)]">
                          {a.triggerSource}
                          {a.eventName ? `: ${a.eventName}` : ""}
                        </span>
                      </div>
                      <p className="text-xs ic-muted">
                        Role: {a.roleScope}
                        {a.cronExpression ? ` · Cron: ${a.cronExpression}` : ""} · Next run:{" "}
                        <strong data-testid={`studio-next-run-${a.id}`}>
                          {a.nextRunAt ? formatDateTime(a.nextRunAt) : "On trigger"}
                        </strong>
                        {a.lastRunAt ? ` · Last run: ${formatDateTime(a.lastRunAt)}` : ""}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busyId === a.id}
                        onClick={() => void handleToggleActive(a)}
                        className="ic-btn-sm ic-btn-secondary text-xs"
                        data-testid={`studio-toggle-${a.id}`}
                      >
                        {a.isActive ? "Turn OFF" : "Turn ON"}
                      </button>
                      <button
                        type="button"
                        disabled={!a.isActive || busyId === a.id}
                        onClick={() => void handleTriggerNow(a)}
                        className="ic-btn-sm ic-btn-primary text-xs"
                        data-testid={`studio-run-${a.id}`}
                      >
                        Run now
                      </button>
                    </div>
                  </div>

                  {/* Run history */}
                  <div className="border-t border-[var(--border-default)] pt-2 space-y-1">
                    <p className="text-xs font-semibold">Run history ({a.runs?.length ?? 0})</p>
                    {!a.runs || a.runs.length === 0 ? (
                      <p className="text-[11px] ic-muted">No runs recorded yet.</p>
                    ) : (
                      <ul className="space-y-1 text-xs" data-testid={`studio-runs-${a.id}`}>
                        {a.runs.slice(0, 5).map((r) => (
                          <li
                            key={r.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded ic-subtle px-2.5 py-1.5"
                          >
                            <span>
                              <strong>{r.status}</strong> ({r.triggerSource}) ·{" "}
                              {r.summary || `${r.recipientCount} recipient(s)`}
                            </span>
                            <span className="flex items-center gap-2">
                              <span className="ic-muted text-[11px]">
                                {formatDateTime(r.startedAt)}
                              </span>
                              {r.mailId ? (
                                <Link
                                  href={`/mails/${r.mailId}`}
                                  className="underline font-semibold"
                                >
                                  Mail
                                </Link>
                              ) : null}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Per-company Webhook API Keys (HR Only) */}
          {userRole === "HR" ? (
            <div className="ic-card p-5 space-y-3" data-testid="hr-webhook-keys-card">
              <h3 className="text-base font-bold">Signed webhook API keys</h3>
              <p className="text-xs ic-muted">
                External systems can call <code>POST /api/webhooks/automations</code> with{" "}
                <code>x-api-key</code> and HMAC-SHA256 <code>x-webhook-signature</code>.
              </p>

              <form onSubmit={handleCreateWebhookKey} className="flex flex-wrap gap-2">
                <input
                  type="text"
                  required
                  placeholder="Key label (e.g. CRM Production)"
                  aria-label="Webhook key label"
                  value={newKeyName}
                  onChange={(e) => setNewKeyName(e.target.value)}
                  className="ic-input flex-1 text-xs"
                  data-testid="webhook-key-name-input"
                />
                <button
                  type="submit"
                  className="ic-btn-sm ic-btn-primary text-xs"
                  data-testid="webhook-key-create-btn"
                >
                  Generate API key
                </button>
              </form>

              {revealedKey ? (
                <div
                  role="status"
                  className="rounded border border-[var(--warning)] p-3 text-xs space-y-1"
                  data-testid="webhook-key-revealed"
                >
                  <p className="font-bold">Save your signing secret now (shown once):</p>
                  <p>
                    API Key (<code>x-api-key</code>):{" "}
                    <code className="font-mono select-all">{revealedKey.keyPrefix}</code>
                  </p>
                  <p>
                    Signing Secret:{" "}
                    <code className="font-mono select-all">{revealedKey.signingSecret}</code>
                  </p>
                </div>
              ) : null}

              {webhookKeys.length > 0 ? (
                <ul className="space-y-1.5 text-xs">
                  {webhookKeys.map((k) => (
                    <li
                      key={k.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--border-default)] px-3 py-2"
                    >
                      <span>
                        <strong>{k.name}</strong> · <code>{k.keyPrefix}</code> ·{" "}
                        {k.isActive ? "Active" : "Revoked"}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleToggleWebhookKey(k)}
                        className="ic-btn-sm ic-btn-secondary text-xs"
                      >
                        {k.isActive ? "Revoke" : "Re-enable"}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
