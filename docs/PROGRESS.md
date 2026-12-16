# Inbox Craft — Progress Log

## Completed: Full Platform (Prompts 1–9)

### What Works

- **Project & Multi-Tenant PostgreSQL Setup (Prompt 1)**:
  - Next.js 16 (App Router) + TypeScript + Tailwind CSS v4 + Prisma 6 + PostgreSQL + ESLint + Prettier + Vitest + Playwright.
  - `docker-compose.yml` for PostgreSQL 17 and `scripts/local-postgres.mjs` (`npm run db:local`) for local development without Docker.
  - Full multi-tenant Prisma schema with `[companyId, createdAt]` indexes on all company-owned tables, `User_companyId_role_check`, `ApprovalDelegation`, `CompanySettings`, and delivery tracking fields on `Mail` & `Recipient`.
  - Strict tenant-scoping helper `forTenant(companyId)` in `src/lib/tenant.ts`.
  - `/health` route and light/dark layout with FOUC prevention + `ThemeToggle`.
- **Authentication, Root Console & HR Team/Settings Controls (Prompt 2)**:
  - Single `/login` page with Argon2id password verification, 6-digit email OTP, `httpOnly` DB-backed session cookies, logout, sliding inactivity timeout, lockout after 5 attempts (3 for `ROOT_ADMIN`), `ROOT_ADMIN` TOTP + 8 hashed recovery codes, new-device alert emails, forced first-login password change, single-use forgot/reset links, and role-based redirects.
  - Root Console (`/root`, `ROOT_ADMIN` only) and HR Dashboard (`/hr`, `HR` only) with user creation inside own company, support access toggle, `leaveRequiresHrApproval`, `dailySendCap`, `highVolumeAlertThreshold`, and `testModeEnabled`/`testModeEmail` controls.
- **Complete STAFF Area (Prompt 3)**:
  - Compose with templates, `INTERNAL` / `EXTERNAL` scope, `MailTypeRule` types, CSV upload (`email,name,company`) with deduplication and 1,000+ recipient support, Anthropic AI generation with template fallback, draft saving & editing (`MailVersion` history).
  - Leave requests sending direct internal mail to Manager and HR, showing status and `decisionNote`.
  - `My mails` with live status, delivery statuses & `notSentReason`, note thread, version history, and edit/resubmit.
  - Staff automations and staff-only `My numbers`.
- **Complete MANAGER Area (Prompt 4)**:
  - Approval queue with automatic safety/quality checks, Approve / Reject with required reason + quick reasons / Send note (`CHANGES_REQUESTED`), server-enforced HR-level blocking (`403` on direct `APPROVE` + `"This needs HR"` / `"Request HR"`), Manager own mails, leave approval from app or inside mail, 24h reminders, delegation, per-person `Team numbers`, and Manager automations.
- **Real External & Internal Sending Engine (Prompt 5)**:
  - Queues approved sends via `pg-boss` (`mail-send-dispatch` in `src/lib/jobs.ts`) and `processMailSendJob` (`src/lib/send-engine.ts`) in 100-recipient Resend batches with rate-limit pacing and exponential backoff retries.
  - Per-recipient delivery statuses (`SENT`, `DELIVERED`, `OPENED`, `CLICKED`, `BOUNCED`, `COMPLAINED`, `SKIPPED_SUPPRESSED`, `HELD_BACK`, `TEST_SENT`, `FAILED`) with visible `notSentReason`.
  - Public `/unsubscribe` (`POST /api/public/unsubscribe`) and Svix-verified Resend webhooks (`POST /api/webhooks/resend`), plus company test mode.
- **Reply Tracking, Classification & Alerts (Prompt 6)**:
  - Per-mail signed `replyToAddress` (`src/lib/reply-to.ts`), AI reply classification (`ACCEPTED` / `REJECTED` / `NEEDS_FOLLOW_UP`, `isAngry`) via Anthropic or fallback, manual label overrides on `/mails/[mailId]`, automatic stopping of follow-up automations on reply, and `ManagerAlert` notifications for angry or important rejections.
- **HR Analytics, 2,000+ Mail Daily Report & Report Sharing (Prompt 7)**:
  - PostgreSQL `$queryRaw` analytics (`src/lib/analytics.ts`) across external & internal views, delivery funnel, by person/company/hour, leave counts, and `AnnouncementRead` rate.
  - Daily Report date picker for 2,050+ mails, configurable high-volume alert, paginated click-through mails, revocable `ReportShare` links for Manager/Staff, CSV exports, and weekly HR email summaries.
- **Universal Automation Engine & Company Mail Health (Prompt 8)**:
  - Role-wide Automation Studio (`SCHEDULE` cron, `CSV_UPLOAD`, signed per-company `WEBHOOK`, and `EVENT` triggers for `NEW_EMPLOYEE_ADDED` / `LEAVE_APPROVED`), presets across Staff/Manager/HR, template/AI generation, approval path enforcement, On/Off toggle, and `AutomationRun` history.
  - `/mail-health` & HR Mail Health tab with live `node:dns/promises` SPF/DKIM/DMARC/MX checks + fix instructions, external bounce & complaint rate warnings (`> 3%`), and suppression list management.
- **Root SaaS Controls, HR Approvals/Announcements, Security & Deployment Readiness (Prompt 9)**:
  - **Root Console SaaS Management**: Change-Request Inbox across all companies (`GET/PATCH /api/root/change-requests`) where Roshini sets `IN_PROGRESS`, `DONE`, or `DECLINED` with notes and questions that notify requesters via email + live `/change-requests` unread badge (`AppShell`). Added `CompanyPlan` (`STARTER`, `GROWTH`, `ENTERPRISE`), `maxUsers` & `monthlyEmailLimit` server enforcement (`src/lib/company-limits.ts`), live monthly usage counters, and Suspend / Reactivate company controls (`PATCH /api/root/companies/[companyId]`) that immediately revoke sessions and block suspended tenant logins/sends.
  - **HR Governance**: Added HR-only Approval Queue (`GET /api/hr/queue`, `POST /api/hr/queue/[mailId]/decision`) supporting final `APPROVE`, `REJECT`, and `REQUEST_CHANGES` note loop for `WAITING_HR` mails; HR-only `MailTypeRule` editor (`/api/hr/mail-type-rules`); and HR Announcement publisher (`/api/hr/announcements`) + interactive `CompanyAnnouncementsBanner` (`POST /api/announcements/[announcementId]/read`) across Staff and Manager workspaces.
  - **Security Hardening & Full Route Coverage**: Added `src/proxy.ts` CSRF Origin/Referer/Fetch-Metadata verification, Next.js `headers()` security policy (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, CSP, HSTS in production), sliding-window IP rate limiter (`src/lib/rate-limit.ts`), structured JSON logger with credential redaction (`src/lib/logger.ts`), React error boundaries (`src/app/error.tsx`, `src/app/global-error.tsx`), and `tests/integration/api-security-matrix.test.ts` testing unauthenticated (`401`), wrong-role (`403`), and cross-tenant isolation (`403`/`404`) across all API routes.
  - **CI, Containerization & Docs**: Added `.github/workflows/ci.yml`, production multi-stage `Dockerfile` (`output: "standalone"`), `.dockerignore`, and `docs/DEPLOY.md` (Railway, Render, Docker, backups, and complete env reference).

### Commands to Run

- Start PostgreSQL (Docker): `docker compose up -d`
- Start PostgreSQL (local without Docker): `npm run db:local`
- Fresh reset + migrate + seed: `npm run db:reset`
- Seed 2,050 analytics mails for one day: `npm run db:seed:analytics`
- Start dev server: `npm run dev`
- Typecheck: `npm run typecheck`
- Lint: `npm run lint`
- Format check: `npm run format:check`
- Production build: `npm run build`
- Unit & integration tests: `npm test`
- Playwright E2E tests: `npm run test:e2e`

### Seeded Demo Credentials

- **ROOT_ADMIN (`Roshini Shanmugam`)**: Email and password come from `ROOT_ADMIN_EMAIL` and `ROOT_ADMIN_PASSWORD` in `.env`. On first login, enrolls TOTP and displays 8 one-time recovery codes.
- **QuantumQ (`HR`: `dhilip@quantumq.io`, `MANAGER`: `aakash@quantumq.io`, `STAFF`: `chithritha@quantumq.io`)**: Random one-time passwords printed once during `npm run db:seed`; forced password change on first login. Starter templates and default `MailTypeRule` records are seeded for QuantumQ.

### Known Limits

- `/reference/index.html` was not present in the workspace, so UI uses a custom clean B2B SaaS light/dark design system.
- When `RESEND_API_KEY` is blank in non-production environments, emails go to console + `DevEmailMessage` (`ENABLE_DEV_MAILBOX="true"`).
- When `ANTHROPIC_API_KEY` is blank or unreachable, mail generation and reply classification use deterministic fallback logic.

### What Is Next

- Platform feature scope (Prompts 1–9) is complete and verified against clean migrations, seeded data, unit/integration security tests, and full Playwright E2E coverage; ready for production deployment following `docs/DEPLOY.md`.
