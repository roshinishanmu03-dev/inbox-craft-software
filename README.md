# Inbox Craft

Multi-tenant B2B company mail automation SaaS built with Next.js 16 (App Router), TypeScript, PostgreSQL, Prisma, Tailwind CSS v4, Zod, Argon2, `pg-boss`, Anthropic API, and Resend.

## Prerequisites

- Node.js 22+ (tested on Node 24)
- Docker Desktop (for `docker-compose.yml`), **or** the built-in local PostgreSQL runner (`npm run db:local`)

## VS Code Quick Start

1. Open the project folder in VS Code (`code .`).
2. Copy `.env.example` to `.env` and fill in `ROOT_ADMIN_EMAIL`, `ROOT_ADMIN_PASSWORD`, and `SESSION_SECRET`:
   ```bash
   cp .env.example .env
   ```
3. Install dependencies:
   ```bash
   npm install
   ```
4. Start PostgreSQL in a VS Code Terminal (`Ctrl+\``):
   - **Option A (Docker):**
     ```bash
     docker compose up -d
     ```
   - **Option B (Local PostgreSQL binary via `embedded-postgres`, no Docker required):**
     ```bash
     npm run db:local
     ```
     Keep that terminal open while developing.
5. Run database migrations and seed the database in a second VS Code Terminal:
   ```bash
   npm run db:migrate:deploy
   npm run db:seed
   ```
   > Save the one-time passwords printed once for the QuantumQ demo users (`Dhilip Kumar`, `Aakash`, `Chithritha`).
6. Start the Next.js dev server:
   ```bash
   npm run dev
   ```
7. Open [http://localhost:3000](http://localhost:3000) in your browser (health endpoint: `/health`).

## Useful Commands

- `npm run build` — Build production standalone bundle
- `npm run typecheck` — Run TypeScript compiler checks
- `npm run lint` — Run ESLint
- `npm run format:check` — Verify Prettier formatting
- `npm test` — Run Vitest unit & integration tests (tenant isolation, security matrix, quotas, analytics, webhooks)
- `npm run test:e2e` — Run Playwright end-to-end tests across all roles and mobile/desktop widths
- `npm run db:reset` — Reset database, re-apply migrations, and re-run seed
- `npm run db:seed:analytics` — Generate a 2,050-mail day dataset for analytics verification

## Documentation & Production Deployment

- Architecture & prompt-by-prompt verification log: [docs/PROGRESS.md](docs/PROGRESS.md)
- Production deployment (Railway, Render, Docker), environment variables & PostgreSQL backups: [docs/DEPLOY.md](docs/DEPLOY.md)
- GitHub Actions CI pipeline: [.github/workflows/ci.yml](.github/workflows/ci.yml)
- Multi-stage production container: [Dockerfile](Dockerfile)
