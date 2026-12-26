# Incident runbook

Use this when the site is down, a page crashes, or a school reports a failed save.

## Who is told

Set `ALERT_EMAIL` to the person who should receive production errors. Each server error and browser crash then queues a message that includes the request id. Set `SENTRY_DSN` as well if that person watches Sentry. An uptime check should call `GET /api/health` and page the same person when it fails. These settings live outside the repository; the app cannot name the recipient until they are set.

## Find the request

Every API response includes `X-Request-Id`. Logs print the same id on the `request` and `exception` lines. Ask the reporter for that id, then search the host logs.

## First checks

1. `GET /api/health` should return 200. `GET /api/health?deep=1` also checks the database.
2. If deep health is 503, read the payload: database, migrations, or a missing platform admin.
3. If only one school is affected, check whether that school is suspended.
4. Mail that stays in `EmailOutbox` needs SMTP and the cron secret. See `SECURITY.md`.

## After the fix

Confirm `/api/health?deep=1` is 200, sign in as a test school, and keep the request id with the incident notes.
