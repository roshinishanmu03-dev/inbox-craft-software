# Inbox Craft

Multi-tenant B2B company mail automation SaaS built with Next.js (App Router), TypeScript, PostgreSQL, Prisma, Tailwind CSS, Zod, Argon2, and Resend.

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
7. Open [http://localhost:3000](http://localhost:3000) in your browser (or check `/health`).

## Useful Commands

- `npm run typecheck` — Run TypeScript compiler checks
- `npm run lint` — Run ESLint
- `npm run format:check` — Verify Prettier formatting
- `npm test` — Run Vitest unit & tenant-isolation integration tests
- `npm run test:e2e` — Run Playwright end-to-end tests
- `npm run db:reset` — Reset database, re-apply migrations, and re-run seed
