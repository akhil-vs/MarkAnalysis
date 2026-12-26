# Security policy — TermLens

## Reporting

If you discover a vulnerability, email the repository maintainers privately. Do not open a public issue with exploit details.

## Hardening checklist (operators)

- [ ] Strong `JWT_SECRET` (≥32 random chars recommended; ≥16 required); never commit secrets
- [ ] Optional dedicated `MFA_ENCRYPTION_KEY` for TOTP secrets (falls back to JWT_SECRET)
- [ ] Keep `ALLOW_PUBLIC_SCHOOL_REGISTRATION` unset/`false` unless you intentionally open self-serve campus creation
- [ ] `PLATFORM_ADMIN_PASSWORD` set + `PLATFORM_ADMIN_PASSWORD_LOCKED=true` in production
- [ ] `CLIENT_ORIGIN` includes every SPA origin that uses cookie auth
- [ ] `TRUST_PROXY` correct for your reverse proxy / Vercel
- [ ] CSP left enforced (default in production); only disable temporarily while debugging embeds
- [ ] `PILOT_NOTIFY_EMAIL` (or `VITE_PILOT_CONTACT_EMAIL`) so `/request-pilot` submissions can queue mail
- [ ] SMTP configured or accept that digests / pilot notify stay in `EmailOutbox` as skipped
- [ ] Disaster recovery is the Compose `backup` service (scheduled `pg_dump` plus uploaded files, keep 14) or managed PITR. Platform JSON backup is not a full restore. Rehearse with `docker compose --profile rehearse run --rm backup-rehearse` or `scripts/pg-dump-restore-check.sh` with `BLOB_STORAGE_PATH` set
- [ ] `POSTGRES_PASSWORD` is set; Compose does not publish the API port
- [ ] Optional: `SENTRY_DSN` for error reporting (`@sentry/node` is bundled with the server)
- [ ] `ALERT_EMAIL` set to the person who receives production error mail. See `docs/INCIDENT_RUNBOOK.md`
- [ ] `CRON_SECRET` (≥16 chars) so Vercel Cron can flush mail and apply pupil retention. The routes stay closed until it is set
- [ ] Do not sign in with the documented seed password `password123` — production login rejects it
- [ ] Platform admin must enrol MFA. Set `PLATFORM_ADMIN_REQUIRE_MFA=false` only for a disposable demo
- [ ] GitHub Actions secret `DATABASE_URL` set so the **Migrate database** workflow can advance production schema on main
- [ ] Required checks on `main`, and Vercel production deploys that wait for **CI** and **Migrate database**

## Known product posture

- Public self-serve plans/registration CTAs are **disabled** (`SHOW_PUBLIC_*` flags). The API also refuses `POST /api/schools/register` unless `ALLOW_PUBLIC_SCHOOL_REGISTRATION=true`. Onboarding is invite / sales-led via `/request-pilot` and platform **School pilots** provision.
- MFA TOTP secrets are encrypted at rest (`enc:v1:…`); legacy plaintext values still verify until re-saved.
- Password policy requires at least 10 characters with a letter and a number. Production hosts require 12 characters with upper case, lower case, and a number.
- Rate limiting protects auth, registration, portal session, pilot requests, mark writes/uploads, analytics, exports, and platform backup.
