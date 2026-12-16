"use client";

import { useEffect, useState } from "react";
import { formatDateTime, formatNumber, formatTime } from "@/lib/format";

interface CompanyListItem {
  id: string;
  name: string;
  slug: string;
  domain: string | null;
  plan: "STARTER" | "GROWTH" | "ENTERPRISE";
  maxUsers: number;
  monthlyEmailLimit: number;
  usedEmailsThisMonth?: number;
  isActive: boolean;
  supportAccessEnabled: boolean;
  supportAccessGrantedAt: string | null;
  lastActivityAt: string;
  createdAt: string;
  _count: {
    users: number;
    mails: number;
    mailTypeRules: number;
  };
}

interface CompanyUsageSummary {
  companyId: string;
  isActive: boolean;
  plan: "STARTER" | "GROWTH" | "ENTERPRISE";
  maxUsers: number;
  monthlyEmailLimit: number;
  usedUsers: number;
  activeUsers: number;
  usedEmailsThisMonth: number;
  remainingUsers: number;
  remainingEmailsThisMonth: number;
}

export interface RootChangeRequestItem {
  id: string;
  title: string;
  details: string;
  status: "NEW" | "IN_PROGRESS" | "DONE" | "DECLINED";
  rootNote: string | null;
  rootQuestion: string | null;
  requesterReply: string | null;
  updatedByRootAt: string | null;
  requesterRepliedAt: string | null;
  createdAt: string;
  updatedAt: string;
  company: {
    id: string;
    name: string;
    slug: string;
    isActive: boolean;
    plan: "STARTER" | "GROWTH" | "ENTERPRISE";
  };
  requestedBy: { id: string; name: string; email: string; role: string };
}

interface CompanyUserItem {
  id: string;
  email: string;
  name: string;
  role: "HR" | "MANAGER" | "STAFF";
  status: "ACTIVE" | "INACTIVE";
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

interface CompanyDetailPayload {
  company: {
    id: string;
    name: string;
    slug: string;
    domain: string | null;
    plan: "STARTER" | "GROWTH" | "ENTERPRISE";
    maxUsers: number;
    monthlyEmailLimit: number;
    isActive: boolean;
    supportAccessEnabled: boolean;
    supportAccessGrantedAt: string | null;
    lastActivityAt: string;
    createdAt: string;
  };
  usage?: CompanyUsageSummary | null;
  users: CompanyUserItem[];
  settings: {
    timezone: string;
    defaultSenderName: string | null;
    defaultReplyTo: string | null;
    dailyReportHour: number;
  } | null;
  mailTypeRules: Array<{
    id: string;
    type: string;
    level: "HR" | "MANAGER";
  }>;
  numbers: {
    userCount: number;
    activeUserCount: number;
    totalMails: number;
    templateCount: number;
    mailCountsByStatus: Array<{ status: string; count: number }>;
  };
  auditLogs: Array<{
    id: string;
    action: string;
    targetType: string | null;
    createdAt: string;
    actor: { name: string; email: string; role: string } | null;
  }>;
}

interface SupportMailItem {
  id: string;
  scope: string;
  type: string;
  subject: string;
  body: string;
  status: string;
  recipientCount: number;
  createdAt: string;
  author: { name: string; email: string; role: string };
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

const PLAN_PRESETS: Record<
  "STARTER" | "GROWTH" | "ENTERPRISE",
  { maxUsers: number; monthlyEmailLimit: number }
> = {
  STARTER: { maxUsers: 25, monthlyEmailLimit: 10000 },
  GROWTH: { maxUsers: 100, monthlyEmailLimit: 50000 },
  ENTERPRISE: { maxUsers: 500, monthlyEmailLimit: 250000 },
};

export function RootConsoleClient({
  initialCompanies,
  initialChangeRequests = [],
}: {
  initialCompanies: CompanyListItem[];
  initialChangeRequests?: RootChangeRequestItem[];
}) {
  const [companies, setCompanies] = useState<CompanyListItem[]>(initialCompanies);
  const [changeRequests, setChangeRequests] =
    useState<RootChangeRequestItem[]>(initialChangeRequests);
  const [crStatusFilter, setCrStatusFilter] = useState<
    "ALL" | "NEW" | "IN_PROGRESS" | "DONE" | "DECLINED"
  >("ALL");
  const [crNotes, setCrNotes] = useState<Record<string, string>>({});
  const [crQuestions, setCrQuestions] = useState<Record<string, string>>({});
  const [busyCrId, setBusyCrId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string>(initialCompanies[0]?.id || "");
  const [detail, setDetail] = useState<CompanyDetailPayload | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Company plan & suspend controls
  const [editPlan, setEditPlan] = useState<"STARTER" | "GROWTH" | "ENTERPRISE">("STARTER");
  const [editMaxUsers, setEditMaxUsers] = useState(25);
  const [editMonthlyLimit, setEditMonthlyLimit] = useState(10000);
  const [savingCompanyPlan, setSavingCompanyPlan] = useState(false);
  const [togglingCompanyActive, setTogglingCompanyActive] = useState(false);

  // Create company form
  const [companyName, setCompanyName] = useState("");
  const [companySlug, setCompanySlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [companyDomain, setCompanyDomain] = useState("");
  const [creatingCompany, setCreatingCompany] = useState(false);

  // Create user form
  const [newUserName, setNewUserName] = useState("");
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserRole, setNewUserRole] = useState<"HR" | "MANAGER" | "STAFF">("HR");
  const [creatingUser, setCreatingUser] = useState(false);

  // One-time password reveal banner
  const [oneTimeReveal, setOneTimeReveal] = useState<{
    email: string;
    password: string;
    label: string;
  } | null>(null);

  // Support access mail contents (only loaded when granted)
  const [supportMails, setSupportMails] = useState<SupportMailItem[] | null>(null);
  const [loadingMails, setLoadingMails] = useState(false);

  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function refreshCompanies(selectCompanyId?: string) {
    const res = await fetch("/api/root/companies", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setCompanies(data.companies || []);
      if (selectCompanyId) {
        setSelectedId(selectCompanyId);
      }
    }
  }

  async function loadCompanyDetail(
    companyId: string,
    options?: { preserveSupportMails?: boolean },
  ) {
    if (!companyId) {
      setDetail(null);
      return;
    }
    setLoadingDetail(true);
    if (!options?.preserveSupportMails) {
      setSupportMails(null);
    }
    setError("");
    try {
      const res = await fetch(`/api/root/companies/${companyId}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to load company details.");
        return;
      }
      setDetail(data);
    } catch {
      setError("Network error loading company details.");
    } finally {
      setLoadingDetail(false);
    }
  }

  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    fetch(`/api/root/companies/${selectedId}`, { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setError(data.error || "Failed to load company details.");
          return;
        }
        setSupportMails(null);
        setDetail(data);
        if (data?.company) {
          setEditPlan(data.company.plan || "STARTER");
          setEditMaxUsers(data.company.maxUsers ?? 25);
          setEditMonthlyLimit(data.company.monthlyEmailLimit ?? 10000);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError("Network error loading company details.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  async function handleCreateCompany(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    setCreatingCompany(true);
    try {
      const res = await fetch("/api/root/companies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: companyName,
          slug: companySlug || slugify(companyName),
          domain: companyDomain,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to create company.");
        return;
      }
      setCompanyName("");
      setCompanySlug("");
      setSlugEdited(false);
      setCompanyDomain("");
      setNotice(`Company "${data.company.name}" created with default mail type rules.`);
      await refreshCompanies(data.company.id);
    } catch {
      setError("Network error creating company.");
    } finally {
      setCreatingCompany(false);
    }
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId) return;
    setError("");
    setNotice("");
    setOneTimeReveal(null);
    setCreatingUser(true);
    try {
      const res = await fetch(`/api/root/companies/${selectedId}/users`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newUserName,
          email: newUserEmail,
          role: newUserRole,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to create user.");
        return;
      }
      setOneTimeReveal({
        email: data.user.email,
        password: data.oneTimePassword,
        label: `New ${data.user.role} user created`,
      });
      setNewUserName("");
      setNewUserEmail("");
      await Promise.all([refreshCompanies(), loadCompanyDetail(selectedId)]);
    } catch {
      setError("Network error creating user.");
    } finally {
      setCreatingUser(false);
    }
  }

  async function handleChangeRole(userId: string, role: "HR" | "MANAGER" | "STAFF") {
    setError("");
    setNotice("");
    setBusyUserId(userId);
    try {
      const res = await fetch(`/api/root/users/${userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "CHANGE_ROLE", role }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to update role.");
        return;
      }
      setNotice(`Updated ${data.user.name}'s role to ${data.user.role}.`);
      await loadCompanyDetail(selectedId);
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleToggleStatus(user: CompanyUserItem) {
    const nextStatus = user.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
    setError("");
    setNotice("");
    setBusyUserId(user.id);
    try {
      const res = await fetch(`/api/root/users/${user.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "SET_STATUS", status: nextStatus }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to update user status.");
        return;
      }
      setNotice(
        `${data.user.name} is now ${data.user.status === "ACTIVE" ? "active" : "deactivated"}.`,
      );
      await loadCompanyDetail(selectedId);
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleResetPassword(user: CompanyUserItem) {
    setError("");
    setNotice("");
    setOneTimeReveal(null);
    setBusyUserId(user.id);
    try {
      const res = await fetch(`/api/root/users/${user.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "RESET_PASSWORD" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to reset password.");
        return;
      }
      setOneTimeReveal({
        email: data.user.email,
        password: data.oneTimePassword,
        label: `Password reset for ${data.user.name}`,
      });
      await loadCompanyDetail(selectedId);
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleLoadSupportMails() {
    if (!selectedId) return;
    setError("");
    setLoadingMails(true);
    try {
      const res = await fetch(`/api/root/companies/${selectedId}/mails`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Support access is required to view mail contents.");
        return;
      }
      if (res.ok) {
        setSupportMails(data.mails || []);
        await loadCompanyDetail(selectedId, { preserveSupportMails: true });
      }
    } catch {
      setError("Network error loading support mails.");
    } finally {
      setLoadingMails(false);
    }
  }

  async function handleSaveCompanyPlan(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId) return;
    setError("");
    setNotice("");
    setSavingCompanyPlan(true);
    try {
      const res = await fetch(`/api/root/companies/${selectedId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE_PLAN",
          plan: editPlan,
          maxUsers: Number(editMaxUsers),
          monthlyEmailLimit: Number(editMonthlyLimit),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to update company plan.");
        return;
      }
      setNotice(
        `Updated ${data.company.name} to ${data.company.plan} (${data.company.maxUsers} users / ${formatNumber(data.company.monthlyEmailLimit)} emails/mo).`,
      );
      await Promise.all([refreshCompanies(), loadCompanyDetail(selectedId)]);
    } finally {
      setSavingCompanyPlan(false);
    }
  }

  async function handleToggleCompanyActive(suspend: boolean) {
    if (!selectedId) return;
    setError("");
    setNotice("");
    setTogglingCompanyActive(true);
    try {
      const res = await fetch(`/api/root/companies/${selectedId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: suspend ? "SUSPEND" : "REACTIVATE",
          ...(suspend ? { reason: "Suspended by Platform Root Admin" } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to update company status.");
        return;
      }
      setNotice(
        `${data.company.name} has been ${data.company.isActive ? "reactivated" : "suspended (active sessions revoked)"}.`,
      );
      await Promise.all([refreshCompanies(), loadCompanyDetail(selectedId)]);
    } finally {
      setTogglingCompanyActive(false);
    }
  }

  async function handleUpdateChangeRequest(
    requestId: string,
    status: "IN_PROGRESS" | "DONE" | "DECLINED",
  ) {
    setError("");
    setNotice("");
    setBusyCrId(requestId);
    try {
      const res = await fetch(`/api/root/change-requests/${requestId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status,
          rootNote: (crNotes[requestId] ?? "").trim() || undefined,
          rootQuestion: (crQuestions[requestId] ?? "").trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to update change request.");
        return;
      }
      setChangeRequests((prev) => prev.map((r) => (r.id === requestId ? data.request : r)));
      setNotice(`Change request "${data.request.title}" set to ${data.request.status}.`);
    } finally {
      setBusyCrId(null);
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Platform Root Console</h1>
          <p className="text-sm ic-muted">
            Manage tenant companies, users, settings, and audit logs. Mail contents remain private
            unless a company grants support access.
          </p>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--danger)] p-3 text-sm font-medium text-[var(--danger)]"
          data-testid="root-error"
        >
          {error}
        </div>
      ) : null}

      {notice ? (
        <div
          role="status"
          className="rounded-lg border border-[var(--border-default)] ic-subtle p-3 text-sm"
          data-testid="root-notice"
        >
          {notice}
        </div>
      ) : null}

      {oneTimeReveal ? (
        <div
          role="status"
          className="rounded-lg border border-[var(--warning)] p-4 ic-card space-y-1"
          data-testid="one-time-password-banner"
        >
          <p className="text-sm font-bold">
            {oneTimeReveal.label} — Save this one-time password (shown once)
          </p>
          <p className="text-sm">
            Email: <span className="font-mono">{oneTimeReveal.email}</span>
          </p>
          <p className="text-sm">
            One-time password:{" "}
            <code
              className="font-mono font-bold px-2 py-0.5 rounded ic-subtle select-all"
              data-testid="one-time-password-value"
            >
              {oneTimeReveal.password}
            </code>
          </p>
        </div>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Create Company Form */}
        <section className="ic-card p-5 space-y-4" aria-labelledby="create-company-heading">
          <h2 id="create-company-heading" className="text-lg font-bold">
            Create company
          </h2>
          <form onSubmit={handleCreateCompany} className="space-y-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="company-name" className="text-sm font-semibold">
                Company name <span aria-hidden="true">*</span>
              </label>
              <input
                id="company-name"
                type="text"
                required
                value={companyName}
                onChange={(e) => {
                  setCompanyName(e.target.value);
                  if (!slugEdited) {
                    setCompanySlug(slugify(e.target.value));
                  }
                }}
                placeholder="Acme Corp"
                className="ic-input"
                data-testid="create-company-name"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="company-slug" className="text-sm font-semibold">
                Slug <span aria-hidden="true">*</span>
              </label>
              <input
                id="company-slug"
                type="text"
                required
                pattern="[a-z0-9-]+"
                value={companySlug}
                onChange={(e) => {
                  setSlugEdited(true);
                  setCompanySlug(e.target.value.toLowerCase());
                }}
                placeholder="acme-corp"
                className="ic-input font-mono"
                data-testid="create-company-slug"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="company-domain" className="text-sm font-semibold">
                Domain (optional)
              </label>
              <input
                id="company-domain"
                type="text"
                value={companyDomain}
                onChange={(e) => setCompanyDomain(e.target.value)}
                placeholder="acme.io"
                className="ic-input"
                data-testid="create-company-domain"
              />
            </div>

            <button
              type="submit"
              disabled={creatingCompany}
              className="ic-btn ic-btn-primary w-full"
              data-testid="create-company-submit"
            >
              {creatingCompany ? "Creating…" : "Create company"}
            </button>
          </form>
        </section>

        {/* All Companies Table */}
        <section className="lg:col-span-2 space-y-3" aria-labelledby="companies-table-heading">
          <div className="flex items-center justify-between">
            <h2 id="companies-table-heading" className="text-lg font-bold">
              Companies ({companies.length})
            </h2>
          </div>

          {companies.length === 0 ? (
            <div className="ic-card p-6 text-center ic-muted text-sm">
              No companies yet. Create the first company using the form.
            </div>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="companies-table-heading"
              className="ic-table-wrapper"
            >
              <table className="ic-table" data-testid="companies-table">
                <thead>
                  <tr>
                    <th>Company</th>
                    <th>Plan &amp; Status</th>
                    <th>Users / Cap</th>
                    <th>Monthly Emails / Cap</th>
                    <th>Last activity</th>
                    <th>Support access</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {companies.map((c) => (
                    <tr
                      key={c.id}
                      className={c.id === selectedId ? "ic-subtle" : undefined}
                      data-testid={`company-row-${c.slug}`}
                    >
                      <th>
                        <div>
                          <p className="font-semibold">{c.name}</p>
                          <p className="text-xs ic-muted font-mono">{c.slug}</p>
                        </div>
                      </th>
                      <td data-label="Plan & Status">
                        <div className="flex flex-wrap gap-1 items-center">
                          <span className="text-xs font-semibold px-2 py-0.5 rounded ic-subtle border border-[var(--border-default)]">
                            {c.plan}
                          </span>
                          <span
                            className={`text-xs font-semibold ${
                              c.isActive ? "text-[var(--success)]" : "text-[var(--danger)]"
                            }`}
                            data-testid={`company-status-${c.slug}`}
                          >
                            {c.isActive ? "ACTIVE" : "SUSPENDED"}
                          </span>
                        </div>
                      </td>
                      <td data-label="Users / Cap">
                        {c._count.users} / {c.maxUsers}
                      </td>
                      <td data-label="Monthly Emails / Cap">
                        {formatNumber(c.usedEmailsThisMonth ?? 0)} /{" "}
                        {formatNumber(c.monthlyEmailLimit)}
                      </td>
                      <td data-label="Last activity" className="text-xs ic-muted">
                        {formatDateTime(c.lastActivityAt)}
                      </td>
                      <td data-label="Support access">
                        <span
                          className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${
                            c.supportAccessEnabled
                              ? "border-[var(--warning)] text-[var(--warning)]"
                              : "border-[var(--border-default)] ic-muted"
                          }`}
                        >
                          {c.supportAccessEnabled ? "Granted" : "Private"}
                        </span>
                      </td>
                      <td data-label="Action">
                        <button
                          type="button"
                          onClick={() => setSelectedId(c.id)}
                          className={`ic-btn-sm text-xs ${
                            c.id === selectedId ? "ic-btn-primary" : "ic-btn-secondary"
                          }`}
                          data-testid={`select-company-${c.slug}`}
                        >
                          {c.id === selectedId ? "Selected" : "Manage"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Selected Company Management */}
      {selectedId ? (
        <section className="space-y-6" aria-live="polite">
          {loadingDetail && !detail ? (
            <div className="ic-card p-6 ic-muted text-sm">Loading company workspace…</div>
          ) : detail ? (
            <>
              <div className="ic-card p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-bold">
                      {detail.company.name}{" "}
                      <span className="text-sm font-mono ic-muted">({detail.company.slug})</span>
                    </h2>
                    <p className="text-xs ic-muted">
                      Domain: {detail.company.domain || "Not set"} · Last activity:{" "}
                      {formatDateTime(detail.company.lastActivityAt)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`text-xs font-semibold px-3 py-1 rounded-full border ${
                        detail.company.isActive
                          ? "border-[var(--success)] text-[var(--success)]"
                          : "border-[var(--danger)] text-[var(--danger)]"
                      }`}
                      data-testid="selected-company-active-badge"
                    >
                      {detail.company.isActive ? "ACTIVE" : "SUSPENDED"}
                    </span>
                    <button
                      type="button"
                      disabled={togglingCompanyActive}
                      onClick={() => void handleToggleCompanyActive(detail.company.isActive)}
                      className={`ic-btn-sm text-xs ${
                        detail.company.isActive
                          ? "ic-btn-secondary text-[var(--danger)]"
                          : "ic-btn-primary"
                      }`}
                      data-testid="toggle-company-suspend-btn"
                    >
                      {togglingCompanyActive
                        ? "Updating…"
                        : detail.company.isActive
                          ? "Suspend company"
                          : "Reactivate company"}
                    </button>
                    <span
                      className={`text-xs font-semibold px-3 py-1 rounded-full border ${
                        detail.company.supportAccessEnabled
                          ? "border-[var(--warning)] text-[var(--warning)]"
                          : "border-[var(--border-default)] ic-muted"
                      }`}
                    >
                      Support Access:{" "}
                      {detail.company.supportAccessEnabled ? "Granted by company" : "Private"}
                    </span>
                  </div>
                </div>

                {/* Aggregate Numbers */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-lg border border-[var(--border-default)] p-3 ic-subtle">
                    <p className="text-xs ic-muted">Users / Plan limit</p>
                    <p className="text-xl font-bold" data-testid="company-usage-users">
                      {detail.numbers.userCount} / {detail.company.maxUsers}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[var(--border-default)] p-3 ic-subtle">
                    <p className="text-xs ic-muted">Monthly emails / limit</p>
                    <p className="text-xl font-bold" data-testid="company-usage-emails">
                      {formatNumber(detail.usage?.usedEmailsThisMonth ?? 0)} /{" "}
                      {formatNumber(detail.company.monthlyEmailLimit)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[var(--border-default)] p-3 ic-subtle">
                    <p className="text-xs ic-muted">Total mails (count only)</p>
                    <p className="text-xl font-bold">{detail.numbers.totalMails}</p>
                  </div>
                  <div className="rounded-lg border border-[var(--border-default)] p-3 ic-subtle">
                    <p className="text-xs ic-muted">Mail type rules</p>
                    <p className="text-xl font-bold">{detail.mailTypeRules.length}</p>
                  </div>
                </div>

                {/* Plan & Quota Form */}
                <form
                  onSubmit={handleSaveCompanyPlan}
                  className="rounded-lg border border-[var(--border-default)] p-4 ic-subtle grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
                  data-testid="company-plan-form"
                >
                  <div className="flex flex-col gap-1">
                    <label htmlFor="root-plan-select" className="text-xs font-semibold">
                      Company plan
                    </label>
                    <select
                      id="root-plan-select"
                      value={editPlan}
                      onChange={(e) => {
                        const nextPlan = e.target.value as "STARTER" | "GROWTH" | "ENTERPRISE";
                        setEditPlan(nextPlan);
                        setEditMaxUsers(PLAN_PRESETS[nextPlan].maxUsers);
                        setEditMonthlyLimit(PLAN_PRESETS[nextPlan].monthlyEmailLimit);
                      }}
                      className="ic-input text-sm"
                      data-testid="root-plan-select"
                    >
                      <option value="STARTER">STARTER</option>
                      <option value="GROWTH">GROWTH</option>
                      <option value="ENTERPRISE">ENTERPRISE</option>
                    </select>
                  </div>

                  <div className="flex flex-col gap-1">
                    <label htmlFor="root-max-users" className="text-xs font-semibold">
                      Max users
                    </label>
                    <input
                      id="root-max-users"
                      type="number"
                      min={1}
                      max={100000}
                      value={editMaxUsers}
                      onChange={(e) => setEditMaxUsers(Number(e.target.value) || 1)}
                      className="ic-input text-sm"
                      data-testid="root-max-users-input"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label htmlFor="root-monthly-limit" className="text-xs font-semibold">
                      Monthly email limit
                    </label>
                    <input
                      id="root-monthly-limit"
                      type="number"
                      min={1}
                      max={50000000}
                      value={editMonthlyLimit}
                      onChange={(e) => setEditMonthlyLimit(Number(e.target.value) || 1)}
                      className="ic-input text-sm"
                      data-testid="root-monthly-limit-input"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={savingCompanyPlan}
                    className="ic-btn-sm ic-btn-primary text-xs"
                    data-testid="root-save-plan-btn"
                  >
                    {savingCompanyPlan ? "Saving plan…" : "Save plan & limits"}
                  </button>
                </form>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Create Company User */}
                <div className="ic-card p-5 space-y-4">
                  <h3 className="text-lg font-bold">Add user to {detail.company.name}</h3>
                  <form onSubmit={handleCreateUser} className="space-y-3">
                    <div className="flex flex-col gap-1">
                      <label htmlFor="root-user-name" className="text-sm font-semibold">
                        Full name <span aria-hidden="true">*</span>
                      </label>
                      <input
                        id="root-user-name"
                        type="text"
                        required
                        value={newUserName}
                        onChange={(e) => setNewUserName(e.target.value)}
                        className="ic-input"
                        data-testid="root-add-user-name"
                      />
                    </div>

                    <div className="flex flex-col gap-1">
                      <label htmlFor="root-user-email" className="text-sm font-semibold">
                        Work email <span aria-hidden="true">*</span>
                      </label>
                      <input
                        id="root-user-email"
                        type="email"
                        required
                        value={newUserEmail}
                        onChange={(e) => setNewUserEmail(e.target.value)}
                        className="ic-input"
                        data-testid="root-add-user-email"
                      />
                    </div>

                    <div className="flex flex-col gap-1">
                      <span className="text-sm font-semibold">Role</span>
                      <div className="grid grid-cols-3 gap-2">
                        {(["HR", "MANAGER", "STAFF"] as const).map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => setNewUserRole(r)}
                            className={`ic-btn-sm text-xs ${
                              newUserRole === r ? "ic-btn-primary" : "ic-btn-secondary"
                            }`}
                            data-testid={`root-new-user-role-${r}`}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={creatingUser}
                      className="ic-btn ic-btn-primary w-full"
                      data-testid="root-add-user-submit"
                    >
                      {creatingUser ? "Adding…" : "Create user & generate password"}
                    </button>
                  </form>
                </div>

                {/* Company Users Management */}
                <div className="lg:col-span-2 space-y-3">
                  <h3 id="company-users-heading" className="text-lg font-bold">
                    Company users ({detail.users.length})
                  </h3>

                  {detail.users.length === 0 ? (
                    <div className="ic-card p-6 text-center ic-muted text-sm">
                      No users in {detail.company.name} yet. Add the first HR, manager, or staff
                      user.
                    </div>
                  ) : (
                    <div
                      tabIndex={0}
                      role="region"
                      aria-labelledby="company-users-heading"
                      className="ic-table-wrapper"
                    >
                      <table className="ic-table" data-testid="company-users-table">
                        <thead>
                          <tr>
                            <th>User</th>
                            <th>Role (1-click)</th>
                            <th>Status</th>
                            <th>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {detail.users.map((u) => (
                            <tr key={u.id} data-testid={`user-row-${u.email}`}>
                              <th>
                                <div>
                                  <p className="font-semibold">{u.name}</p>
                                  <p className="text-xs ic-muted">{u.email}</p>
                                  {u.mustChangePassword ? (
                                    <span className="text-[11px] font-medium text-[var(--warning)]">
                                      Must change password
                                    </span>
                                  ) : null}
                                </div>
                              </th>
                              <td data-label="Role">
                                <div className="flex flex-wrap gap-1">
                                  {(["HR", "MANAGER", "STAFF"] as const).map((r) => (
                                    <button
                                      key={r}
                                      type="button"
                                      disabled={busyUserId === u.id || u.role === r}
                                      onClick={() => handleChangeRole(u.id, r)}
                                      className={`px-2.5 py-1.5 rounded text-xs font-semibold border cursor-pointer ${
                                        u.role === r
                                          ? "bg-[var(--brand)] text-[var(--brand-fg)] border-transparent"
                                          : "ic-btn-secondary"
                                      }`}
                                      data-testid={`role-btn-${u.email}-${r}`}
                                    >
                                      {r}
                                    </button>
                                  ))}
                                </div>
                              </td>
                              <td data-label="Status">
                                <span
                                  className={`text-xs font-semibold ${
                                    u.status === "ACTIVE"
                                      ? "text-[var(--success)]"
                                      : "text-[var(--danger)]"
                                  }`}
                                >
                                  {u.status}
                                </span>
                              </td>
                              <td data-label="Actions">
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    disabled={busyUserId === u.id}
                                    onClick={() => handleToggleStatus(u)}
                                    className="ic-btn-sm ic-btn-secondary text-xs"
                                    data-testid={`toggle-status-${u.email}`}
                                  >
                                    {u.status === "ACTIVE" ? "Deactivate" : "Reactivate"}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyUserId === u.id}
                                    onClick={() => handleResetPassword(u)}
                                    className="ic-btn-sm ic-btn-secondary text-xs"
                                    data-testid={`reset-pw-${u.email}`}
                                  >
                                    Reset PW
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              {/* Settings, Rules, Audit Logs & Support Access */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="ic-card p-5 space-y-4">
                  <h3 className="text-lg font-bold">Settings &amp; mail type rules</h3>
                  {detail.settings ? (
                    <dl className="grid grid-cols-2 gap-2 text-sm">
                      <dt className="ic-muted">Timezone</dt>
                      <dd className="font-mono">{detail.settings.timezone}</dd>
                      <dt className="ic-muted">Sender name</dt>
                      <dd>{detail.settings.defaultSenderName || "—"}</dd>
                      <dt className="ic-muted">Daily report hour</dt>
                      <dd>{detail.settings.dailyReportHour}:00</dd>
                    </dl>
                  ) : null}

                  <div className="space-y-2">
                    <p className="text-xs font-semibold uppercase ic-muted">HR-level types</p>
                    <div className="flex flex-wrap gap-1.5">
                      {detail.mailTypeRules
                        .filter((r) => r.level === "HR")
                        .map((r) => (
                          <span
                            key={r.id}
                            className="text-xs px-2 py-0.5 rounded ic-subtle border border-[var(--border-default)]"
                          >
                            {r.type}
                          </span>
                        ))}
                    </div>
                    <p className="text-xs font-semibold uppercase ic-muted pt-2">
                      Manager-level types
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {detail.mailTypeRules
                        .filter((r) => r.level === "MANAGER")
                        .map((r) => (
                          <span
                            key={r.id}
                            className="text-xs px-2 py-0.5 rounded ic-subtle border border-[var(--border-default)]"
                          >
                            {r.type}
                          </span>
                        ))}
                    </div>
                  </div>
                </div>

                <div className="ic-card p-5 space-y-4">
                  <h3 className="text-lg font-bold">Support mail access &amp; audit logs</h3>

                  <div className="rounded-lg border border-[var(--border-default)] p-3 ic-subtle space-y-2">
                    <p className="text-sm font-semibold">Mail content privacy</p>
                    {detail.company.supportAccessEnabled ? (
                      <>
                        <p className="text-xs ic-muted">
                          {detail.company.name} has granted support access. Viewing mail contents is
                          audit-logged.
                        </p>
                        <button
                          type="button"
                          onClick={handleLoadSupportMails}
                          disabled={loadingMails}
                          className="ic-btn-sm ic-btn-primary text-xs"
                          data-testid="load-support-mails"
                        >
                          {loadingMails ? "Loading…" : "View mail contents (logged)"}
                        </button>
                      </>
                    ) : (
                      <p className="text-xs ic-muted" data-testid="support-access-blocked-notice">
                        Mail contents are locked. {detail.company.name} must grant support access
                        from their HR dashboard before root admin can view any mail contents.
                      </p>
                    )}

                    {supportMails !== null ? (
                      <div className="pt-2 space-y-2" data-testid="support-mails-list">
                        {supportMails.length === 0 ? (
                          <p className="text-xs ic-muted">No mails exist in this company yet.</p>
                        ) : (
                          supportMails.map((m) => (
                            <div
                              key={m.id}
                              className="rounded border border-[var(--border-default)] p-2 bg-[var(--bg-card)] text-xs"
                            >
                              <p className="font-semibold">{m.subject}</p>
                              <p className="ic-muted">
                                {m.scope} · {m.type} · {m.status}
                              </p>
                            </div>
                          ))
                        )}
                      </div>
                    ) : null}
                  </div>

                  <div className="space-y-2 max-h-64 overflow-auto">
                    <p className="text-xs font-semibold uppercase ic-muted">Recent audit log</p>
                    {detail.auditLogs.length === 0 ? (
                      <p className="text-xs ic-muted">No audit events recorded yet.</p>
                    ) : (
                      <ul className="space-y-1.5 text-xs" data-testid="company-audit-logs">
                        {detail.auditLogs.map((log) => (
                          <li
                            key={log.id}
                            className="flex items-center justify-between gap-2 border-b border-[var(--border-default)] pb-1"
                          >
                            <span>
                              <span className="font-mono font-semibold">{log.action}</span>
                              {log.actor ? ` by ${log.actor.name}` : ""}
                            </span>
                            <span className="ic-muted shrink-0">{formatTime(log.createdAt)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </div>
            </>
          ) : null}
        </section>
      ) : null}

      {/* Platform Change-Request Inbox across all companies */}
      <section className="ic-card p-5 space-y-4" aria-labelledby="root-cr-inbox-heading">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="root-cr-inbox-heading" className="text-lg font-bold">
              Change-request inbox across all companies ({changeRequests.length})
            </h2>
            <p className="text-xs ic-muted">
              Update status, send a note, or ask the requester a clarification question. Requesters
              receive an in-app notification and email.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(["ALL", "NEW", "IN_PROGRESS", "DONE", "DECLINED"] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setCrStatusFilter(st)}
                className={`ic-btn-sm text-xs ${
                  crStatusFilter === st ? "ic-btn-primary" : "ic-btn-secondary"
                }`}
                data-testid={`root-cr-filter-${st}`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        {(() => {
          const filtered = changeRequests.filter(
            (r) => crStatusFilter === "ALL" || r.status === crStatusFilter,
          );
          if (filtered.length === 0) {
            return (
              <p className="text-xs ic-muted" data-testid="root-cr-empty">
                No change requests matching {crStatusFilter}.
              </p>
            );
          }
          return (
            <ul className="space-y-3" data-testid="root-cr-inbox">
              {filtered.map((reqItem) => (
                <li
                  key={reqItem.id}
                  className="rounded-lg border border-[var(--border-default)] p-4 space-y-3"
                  data-testid={`root-cr-item-${reqItem.id}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-bold text-sm">{reqItem.title}</p>
                      <p className="text-xs ic-muted">
                        {reqItem.company.name} ({reqItem.company.plan}) · Requester:{" "}
                        {reqItem.requestedBy.name} &lt;{reqItem.requestedBy.email}&gt; (
                        {reqItem.requestedBy.role}) · {formatDateTime(reqItem.createdAt)}
                      </p>
                    </div>
                    <span
                      className="text-xs font-semibold px-2.5 py-0.5 rounded-full border border-[var(--border-default)] ic-subtle"
                      data-testid={`root-cr-status-${reqItem.id}`}
                    >
                      {reqItem.status}
                    </span>
                  </div>

                  <p className="text-sm whitespace-pre-wrap">{reqItem.details}</p>

                  {reqItem.requesterReply ? (
                    <div className="rounded border border-[var(--border-default)] ic-subtle p-2.5 text-xs">
                      <span className="font-semibold">Requester reply:</span>{" "}
                      {reqItem.requesterReply}
                    </div>
                  ) : null}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor={`root-cr-note-${reqItem.id}`}
                        className="text-xs font-semibold"
                      >
                        Admin note (visible to requester)
                      </label>
                      <input
                        id={`root-cr-note-${reqItem.id}`}
                        type="text"
                        value={crNotes[reqItem.id] ?? reqItem.rootNote ?? ""}
                        onChange={(e) =>
                          setCrNotes((prev) => ({ ...prev, [reqItem.id]: e.target.value }))
                        }
                        placeholder="Decision note or progress update…"
                        className="ic-input text-xs"
                        data-testid={`root-cr-note-input-${reqItem.id}`}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor={`root-cr-question-${reqItem.id}`}
                        className="text-xs font-semibold"
                      >
                        Question for requester (optional)
                      </label>
                      <input
                        id={`root-cr-question-${reqItem.id}`}
                        type="text"
                        value={crQuestions[reqItem.id] ?? reqItem.rootQuestion ?? ""}
                        onChange={(e) =>
                          setCrQuestions((prev) => ({ ...prev, [reqItem.id]: e.target.value }))
                        }
                        placeholder="Ask requester for clarification…"
                        className="ic-input text-xs"
                        data-testid={`root-cr-question-input-${reqItem.id}`}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyCrId === reqItem.id}
                      onClick={() => void handleUpdateChangeRequest(reqItem.id, "IN_PROGRESS")}
                      className="ic-btn-sm ic-btn-secondary text-xs"
                      data-testid={`root-cr-inprogress-${reqItem.id}`}
                    >
                      Set IN_PROGRESS
                    </button>
                    <button
                      type="button"
                      disabled={busyCrId === reqItem.id}
                      onClick={() => void handleUpdateChangeRequest(reqItem.id, "DONE")}
                      className="ic-btn-sm ic-btn-primary text-xs"
                      data-testid={`root-cr-done-${reqItem.id}`}
                    >
                      Mark DONE
                    </button>
                    <button
                      type="button"
                      disabled={busyCrId === reqItem.id}
                      onClick={() => void handleUpdateChangeRequest(reqItem.id, "DECLINED")}
                      className="ic-btn-sm ic-btn-secondary text-xs text-[var(--danger)]"
                      data-testid={`root-cr-decline-${reqItem.id}`}
                    >
                      Decline
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          );
        })()}
      </section>
    </div>
  );
}
