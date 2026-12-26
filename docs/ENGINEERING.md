# Engineering notes — TermLens

## Schema & migrations

- **Source of truth:** `server/src/prisma/contract.prisma` + `server/migrations/app/*`
- Prefer `npx prisma db migrate --advance-ref db` (CI workflow **Migrate database**, API boot, Docker). An empty database is built by that same command. CI runs `npm run db:check-migrate`, which migrates an empty database, checks it against the contract, and asks the API for deep health.
- **Migrate database** runs after **CI** succeeds on `main`, and only for the commit CI checked. It fails if the `DATABASE_URL` secret is unset, then verifies the schema.
- A migration must also succeed on a database the start-up catch-up reached first. Operations that fail when the object already exists belong in `server/migrations/migrationOps.ts`.
- Embedded catch-up (`ensurePendingSchema` in `ensureSchema.js`) is a **fallback only**:
  - Runs on Vercel cold start by default (cold-start budget; **not** a substitute for CI migrate)
  - Runs when migrate fails/skips, unless `ALLOW_ENSURE_SCHEMA_FALLBACK=false` (fail-closed)
  - **Skipped** after a successful migrate unless `FORCE_ENSURE_SCHEMA=true`
  - Disabled entirely with `SKIP_ENSURE_SCHEMA=true`
  - Production SoT remains the **Migrate database** GitHub Action / Docker migrate step — do not rely on ensure alone for new columns
- Do not edit legacy `server/prisma/schema.prisma` / `server/prisma/migrations/*` for new work.
- Interactive Prisma `$transaction` clients are wrapped with the same tenant proxy as the root client.

## Release checks

Production must not move forward when a required check fails. These settings live outside the repository:

1. GitHub Actions secret `DATABASE_URL` — the production Postgres URL. Without it, **Migrate database** fails.
2. Branch protection on `main` — require the CI jobs `test`, `lint`, `api-integration`, and `e2e` before merge.
3. Vercel Deployment Checks — hold the production deployment until **CI** and **Migrate database** succeed. Until that is on, Vercel can publish a commit whose checks failed.

## Auth & security

- Set `trust proxy` via `TRUST_PROXY` (defaults to 1 hop on Vercel/production). Rate limits use `req.ip` only — never raw `X-Forwarded-For`.
- CSP enforces in production/Vercel by default; set `CSP_ENFORCE=false` to stay report-only.
- Passwords: min 10 chars, letter + number (`validatePasswordPolicy`). Hashing via `bcryptjs` (`hashPassword` / `verifyPassword`). Production hosts require 12 characters with upper case, lower case, and a number.
- A locked-out user can ask for a reset at `/forgot-password`. The API emails a one-hour link and sends that message before the request returns. Other queued mail is sent when it is created. The Vercel mail cron runs once a day, which Hobby accounts allow, and retries anything still waiting. A long-running API also flushes every minute.
- Optional error reporting: set `SENTRY_DSN` (`@sentry/node` is a server dependency) and `ALERT_EMAIL` for the operator who should receive the request id. See [`INCIDENT_RUNBOOK.md`](./INCIDENT_RUNBOOK.md).
- Responses include `X-Request-Id`.

## School pilots

- Public form: `POST /api/pilot-requests` (rate-limited) → `PilotRequest` rows.
- Platform admin: `GET/PATCH /api/platform/pilot-requests`, `POST .../provision` (creates school + principal).
- Schema catch-up: `ensurePilotRequestsSchema` in `ensureSchema.js` (also listed in `CATCHUP_MIGRATION_NAMES`).
- Notify: `queueEmail` with `kind: "pilot_request"` when `PILOT_NOTIFY_EMAIL` or `VITE_PILOT_CONTACT_EMAIL` is set.
- Sales materials: [`docs/pitch/`](./pitch/README.md) · readiness: [`docs/SCHOOL_PILOT_READINESS.md`](./SCHOOL_PILOT_READINESS.md).

## Observability

- Structured JSON logs (`LOG_LEVEL=debug|info|warn|error`)
- Request middleware logs method/path/status/duration
- Public `GET /api/health` and `?deep=1` (DB ping only). Schema inventory is **platform admin** `/api/platform/health/deep` only.
- Responses include `X-API-Version: 1` (current surface is unversioned `/api/*` = v1).

## Prisma release channel

Production dependencies currently track **Prisma ORM 8 release candidates** (`prisma` / `@prisma/orm-postgres`). Pin or upgrade to a stable 8.x once available; treat RC bumps as high-risk dependency changes.

## Backups & DR

- Platform JSON backup (`POST /api/platform/backup`) exports configuration-oriented rows and **merge-restores only school profile fields + exam paper schedules**. Response includes `restoreCapabilities`. It is not a disaster-recovery copy.
- Compose service `backup` runs `scripts/pg-dump-backup.sh` on a loop (`BACKUP_INTERVAL_SECONDS`, default 86400, minimum 60) and writes custom-format dumps to the `backups` volume. `BACKUP_KEEP` (default 14 on that service) deletes older top-level `marks-*.dump` files after a successful dump. A manual run with `BACKUP_KEEP` unset does not delete existing files.
- Rehearse restore without modifying the live database: `docker compose --profile rehearse run --rm backup-rehearse`, or `scripts/pg-dump-restore-check.sh`. Both restore into a scratch database (`marks_restore_check` by default) and drop it. The script refuses to use the live database name, `postgres`, `template0`, or `template1`. CI runs the same check against the ephemeral database.
- Managed Postgres (Vercel and other hosted databases) should use the provider's point-in-time recovery. Do not store these dumps as GitHub Actions artifacts; they contain pupil data.
- App migrations under `server/migrations/app/` are forward-only (`operations` only). Rollback is restore a dump, or redeploy an older build against a schema it still understands. Do not add a down migration to reverse applied SQL.

## Blob storage

- Default: logos/photos as Postgres bytes.
- Optional filesystem backend: `BLOB_STORAGE=filesystem` + `BLOB_STORAGE_PATH=…` stores files and sets `logoStorageKey` / `photoStorageKey`.

## Background jobs

- Long-running API (`server/src/index.js`) can flush the email outbox and run digests via `ENABLE_BACKGROUND_JOBS` (on by default in non-Vercel production). Disabled on Vercel — use platform **Run digests** / **Flush mail** or `GET /api/cron/mail` there.
- A failed send stays `FAILED` and is retried up to 6 attempts (15 minutes, then 1h, 4h, 12h, 24h). Logs record the outbox id and kind, not the recipient or subject. With SMTP unset, new rows are `SKIPPED` and existing `FAILED` rows are left for the next flush after SMTP is configured.

## Deferred / follow-on

- Shared Redis (or similar) cache for multi-instance analytics
- S3/CDN backend for `blobStore.js` (filesystem path is the interim off-DB option)
- Billing / entitlements (pricing UI exists; public plans CTAs remain off — sales-led / invite-only GTM via `/request-pilot`)
- Full OpenAPI document (version header is the interim contract marker)
- Postgres RLS / composite tenant FKs for defense-in-depth beyond the ALS proxy

See also [PRIVACY.md](./PRIVACY.md), [SCHOOL_PILOT_READINESS.md](./SCHOOL_PILOT_READINESS.md), and [SECURITY.md](../SECURITY.md).
