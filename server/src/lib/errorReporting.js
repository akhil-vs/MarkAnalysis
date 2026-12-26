/**
 * Optional error reporting. When SENTRY_DSN is set, errors are forwarded via
 * @sentry/node. Otherwise they only go to the structured logger.
 */
import { logger } from "./logger.js";

let sentry = null;
let initPromise = null;

export async function initErrorReporting() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const dsn = process.env.SENTRY_DSN;
    if (!dsn) return null;
    try {
      const Sentry = await import("@sentry/node");
      Sentry.init({
        dsn,
        environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || "development",
        tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE || 0),
      });
      sentry = Sentry;
      logger.info("sentry_initialized");
      return Sentry;
    } catch (err) {
      logger.warn("sentry_unavailable", {
        error: err?.message || String(err),
        hint: "Unset SENTRY_DSN or ensure @sentry/node resolves in this runtime",
      });
      return null;
    }
  })();
  return initPromise;
}

export function captureException(err, context = {}) {
  logger.error("exception", {
    error: err?.message || String(err),
    stack: err?.stack,
    ...context,
  });
  if (sentry) {
    try {
      sentry.captureException(err, { extra: context });
    } catch {
      /* ignore reporting failures */
    }
  }
}

/** Queue a note for the named operator when ALERT_EMAIL is set. */
export async function notifyIncident({ requestId, summary, path }) {
  const toEmail = String(process.env.ALERT_EMAIL || "").trim();
  if (!toEmail || !requestId) return null;
  const { queueEmail, sendQueuedMail } = await import("./mailer.js");
  const { runWithoutTenant } = await import("./tenant.js");
  const row = await runWithoutTenant(() => queueEmail({
    toEmail,
    subject: `TermLens error ${requestId}`,
    bodyText: [`Request ${requestId}`, summary || "Server error", path || ""].filter(Boolean).join("\n"),
    kind: "incident_alert",
    meta: { requestId },
  }));
  await sendQueuedMail(row.id);
  return row;
}
