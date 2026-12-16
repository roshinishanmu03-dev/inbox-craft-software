# Inbox Craft — Production Deployment, Environment & Backup Guide

This guide covers deploying **Inbox Craft** to **Railway** or **Render** (or any Docker host), configuring every required environment variable, setting up Resend + DNS, and running automated PostgreSQL backups and error monitoring.

---

## 1. Environment Variables Reference

Configure all required environment variables before first deploy. Keep secrets strictly in the platform secret manager—never commit `.env`.

| Variable                        | Required      | Example / Default                                              | Purpose                                                                                                                           |
| ------------------------------- | ------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                  | Yes           | `postgresql://user:pass@host:5432/inbox_craft?sslmode=require` | PostgreSQL connection string used by Prisma & `pg-boss`.                                                                          |
| `SESSION_SECRET`                | Yes           | `openssl rand -hex 32`                                         | HMAC/encryption key (>= 32 chars) for sessions, pending OTP/TOTP cookies, unsubscribe tokens, and encrypted company webhook keys. |
| `ROOT_ADMIN_EMAIL`              | Yes (seed)    | `roshini@inboxcraft.io`                                        | Platform owner (`ROOT_ADMIN`) email used by `prisma/seed.ts`.                                                                     |
| `ROOT_ADMIN_PASSWORD`           | Yes (seed)    | Strong 16+ char password                                       | Initial Root Admin password used by `prisma/seed.ts`.                                                                             |
| `ROOT_ADMIN_NAME`               | No            | `Roshini Shanmugam`                                            | Display name for seeded Root Admin.                                                                                               |
| `ROOT_ADMIN_TOTP_SECRET`        | No            | `""` (empty)                                                   | Optional pre-generated Base32 TOTP secret; leave blank to enroll interactively on first login and save recovery codes.            |
| `APP_URL`                       | Yes           | `https://app.inboxcraft.io`                                    | Public base URL used for password reset links, public unsubscribe links, and strict CSRF origin checks.                           |
| `INACTIVITY_TIMEOUT_MINUTES`    | No            | `30`                                                           | Idle session expiry timeout in minutes.                                                                                           |
| `RESEND_API_KEY`                | Yes (prod)    | `re_...`                                                       | Resend API key for live transactional + batch sending. When omitted, emails log in non-prod only.                                 |
| `RESEND_FROM_EMAIL`             | Yes (prod)    | `Inbox Craft <no-reply@yourdomain.com>`                        | Verified sender identity on Resend.                                                                                               |
| `RESEND_WEBHOOK_SECRET`         | Yes (prod)    | `whsec_...`                                                    | Resend/Svix signing secret to verify `/api/webhooks/resend` delivery, bounce, complaint, open, and click webhooks.                |
| `RESEND_INBOUND_WEBHOOK_SECRET` | Yes (prod)    | `whsec_...`                                                    | Signing secret to verify `/api/webhooks/resend-inbound` reply tracking events.                                                    |
| `RESEND_RATE_LIMIT_MS`          | No            | `550`                                                          | Minimum delay (ms) between outbound Resend batch calls to stay under provider rate limits.                                        |
| `REPLY_TO_DOMAIN`               | Yes (prod)    | `replies.yourdomain.com`                                       | Domain used to construct per-mail `reply+<mailId>-<sig>@REPLY_TO_DOMAIN` Reply-To headers.                                        |
| `ANTHROPIC_API_KEY`             | Recommended   | `sk-ant-...`                                                   | Anthropic API key for AI mail generation & inbound reply classification (falls back cleanly if unset/offline).                    |
| `ANTHROPIC_MODEL`               | No            | `claude-sonnet-4-20250514`                                     | Anthropic Claude model identifier.                                                                                                |
| `ENABLE_DEV_MAILBOX`            | Prod: `false` | `false`                                                        | MUST be `"false"` in production (automatically disabled when `NODE_ENV=production`).                                              |
| `NODE_ENV`                      | Auto          | `production`                                                   | Controls `Secure` cookies, HSTS headers, and error redaction.                                                                     |

---

## 2. Option A: Deploy on Railway (Recommended)

1. **Create Project & Database**
   - Sign in to [Railway](https://railway.app) -> **New Project** -> **Deploy from GitHub repo** (`craftbox`).
   - Click **+ New** -> **Database** -> **Add PostgreSQL**.
   - Railway automatically sets `DATABASE_URL` inside the linked project or exposes `${{Postgres.DATABASE_URL}}`.

2. **Configure App Service**
   - Railway auto-detects the multi-stage [Dockerfile](../Dockerfile), or uses Nixpacks with:
     - **Build Command**: `npx prisma generate && npm run build`
     - **Start Command**: `npx prisma migrate deploy && node .next/standalone/server.js` (handled automatically by the `Dockerfile` `CMD`).
   - Set **Healthcheck Path**: `/health` (returns HTTP `200` with `{ "status": "ok", "database": "connected" }`).
   - Add all environment variables from Section 1 (`APP_URL` set to your `https://<app>.up.railway.app` or custom domain).

3. **Run One-Time Database Seed**
   - After first deploy completes and tables are migrated, seed Roshini Shanmugam (`ROOT_ADMIN`) and QuantumQ demo company once via Railway CLI or one-off shell:
     ```bash
     railway run npm run db:seed
     ```
   - Capture the generated one-time passwords printed once in stdout, or reset them later inside `/root`.

4. **Custom Domain & SSL**
   - Add your custom domain in **Settings -> Networking -> Custom Domain** and update `APP_URL` to match `https://app.yourdomain.com`.

---

## 3. Option B: Deploy on Render

1. **Provision PostgreSQL**
   - On [Render](https://render.com), click **New + -> PostgreSQL**.
   - Copy the **Internal Database URL** for the Web Service `DATABASE_URL` env var.

2. **Create Web Service (Docker or Node)**
   - Click **New + -> Web Service** -> Connect your repository.
   - Choose **Environment: Docker** (uses [Dockerfile](../Dockerfile) directly) OR **Node**:
     - If using **Docker**: Render runs `Dockerfile` automatically and sets `PORT=10000` (Next.js standalone reads `process.env.PORT` automatically).
     - If using **Node**:
       - Build command: `npm ci && npx prisma generate && npm run build`
       - Start command: `npx prisma migrate deploy && npm run start`
   - Set **Health Check Path** to `/health`.
   - Set all required environment variables from Section 1 (including `APP_URL="https://your-service.onrender.com"`).

3. **Run Initial Seed (Once)**
   - Open Render **Shell** tab on the Web Service after deploy succeeds:
     ```bash
     npm run db:seed
     ```

---

## 4. Option C: Self-Hosted Docker / Docker Compose

Build and run the production image locally or on any VM:

```bash
docker build -t inbox-craft:latest .
docker run -d \
  --name inbox-craft \
  -p 3000:3000 \
  --env-file .env.production \
  inbox-craft:latest
```

---

## 5. Email & Webhook Setup (Resend + DNS)

1. **SPF, DKIM, and DMARC**
   - Add your sending domain in Resend and publish the DNS TXT/CNAME records Resend provides (`resend._domainkey.<domain>` or your configured `dkimSelector`).
   - Log into Inbox Craft as HR -> open **Mail Health** (`/mail-health`) -> set the company domain and selector to verify live SPF, DKIM, and DMARC checks.
2. **Webhooks**
   - Outbound tracking endpoint: `https://<your-domain>/api/webhooks/resend`
     - Subscribe to: `email.delivered`, `email.bounced`, `email.complained`, `email.opened`, `email.clicked`.
     - Copy signing secret into `RESEND_WEBHOOK_SECRET`.
   - Inbound reply tracking endpoint: `https://<your-domain>/api/webhooks/resend-inbound`
     - Route inbound mail MX for `REPLY_TO_DOMAIN` to Resend Inbound and point webhook to `/api/webhooks/resend-inbound`.
     - Copy signing secret into `RESEND_INBOUND_WEBHOOK_SECRET`.
3. **Cron / Scheduled Automations**
   - `pg-boss` handles queued sends and scheduled recurring cron jobs while the server runs. For serverless/sleeping containers, optionally hit `POST /api/automations/run-due` via an external scheduler authenticated with a service session or trigger via the `pg-boss` worker.

---

## 6. PostgreSQL Backup & Restore Guidance

- **Managed Backups (Railway / Render)**:
  - Enable daily automated PostgreSQL snapshots with point-in-time recovery (PITR) retention >= 14 days on Render Paid / Railway Pro volumes.
- **Logical `pg_dump` Backup Command** (daily cron / pre-migration snapshot):
  ```bash
  pg_dump "$DATABASE_URL" \
    --format=custom \
    --no-owner \
    --no-acl \
    --file="inbox_craft_$(date -u +%Y%m%dT%H%M%SZ).dump"
  ```
- **Restore & Monthly Drill Verification** (restore into a staging DB, never overwrite prod blind):
  ```bash
  pg_restore \
    --clean \
    --if-exists \
    --no-owner \
    --no-acl \
    --dbname="$STAGING_DATABASE_URL" \
    inbox_craft_YYYYMMDDTHHMMSSZ.dump
  ```
- **Zero-Downtime Schema Migrations**:
  - Always take a snapshot before deploying schema changes.
  - `Dockerfile` runs `npx prisma migrate deploy` cleanly before `node server.js` boots.

---

## 7. Structured Error Logging & Security Checklist

- Server logs emit structured JSON lines (`level`, `timestamp`, `event`, `error`, `context`) via `src/lib/logger.ts` with automatic redaction of passwords, secrets, API keys, and tokens—ingest stdout/stderr directly into Railway Log Explorer, Render Logs, or Datadog/Logtail.
- Verify `ENABLE_DEV_MAILBOX="false"` and a 32+ char `SESSION_SECRET` in production.
- Verify `/health` returns `200 OK` after every deployment.
