import express from "express";
import cors from "cors";
import compression from "compression";
import { buildCorsAllowlist, isCorsOriginAllowed } from "./lib/corsAllowlist.js";
import cookieParser from "cookie-parser";
import { authRouter } from "./routes/auth.js";
import { usersRouter } from "./routes/users.js";
import { classesRouter } from "./routes/classes.js";
import { subjectsRouter } from "./routes/subjects.js";
import { studentsRouter } from "./routes/students.js";
import { examsRouter } from "./routes/exams.js";
import { marksRouter } from "./routes/marks.js";
import { registersRouter } from "./routes/registers.js";
import { workspaceRouter } from "./routes/workspace.js";
import { approvalsRouter } from "./routes/approvals.js";
import { insightsHomeRouter } from "./routes/insightsHome.js";
import { analyticsRouter } from "./routes/analytics.js";
import { exportsRouter } from "./routes/exports.js";
import { portalRouter } from "./routes/portal.js";
import { answerScriptsRouter } from "./routes/answerScripts.js";
import { scriptPortalRouter } from "./routes/scriptPortal.js";
import { markAccessRouter } from "./routes/markAccess.js";
import { notificationsRouter } from "./routes/notifications.js";
import { schoolRouter } from "./routes/school.js";
import { schoolsRouter } from "./routes/schools.js";
import { timetableRouter } from "./routes/timetable.js";
import { platformRouter } from "./routes/platform.js";
import { boardRouter } from "./routes/board.js";
import { cpdRouter } from "./routes/cpd.js";
import { hallTicketsRouter } from "./routes/hallTickets.js";
import { pilotRequestsRouter } from "./routes/pilotRequests.js";
import { bootstrapAuthSchema, bootstrapSchema } from "./lib/migrateOnStart.js";
import { toErrorPayload } from "./lib/httpErrors.js";
import { securityHeaders } from "./lib/securityHeaders.js";
import { buildHealthPayload, markBootTime } from "./lib/health.js";
import { resolveTrustProxy } from "./lib/clientIp.js";
import { captureException, initErrorReporting, notifyIncident } from "./lib/errorReporting.js";
import { logger, requestLogMiddleware } from "./lib/logger.js";
import { requestIdMiddleware } from "./lib/requestId.js";
import { rateLimit } from "./lib/rateLimit.js";
import { dataLoaderMiddleware } from "./lib/dataLoaders.js";
import { performanceMiddleware } from "./lib/performance.js";
import { monitoringRouter } from "./routes/monitoring.js";
import { cronRouter } from "./routes/cron.js";

markBootTime();
void initErrorReporting();

const app = express();

/** Once per process: wait for migrate/ensure before handling API traffic (Vercel cold start). */
let schemaReady = null;
let authSchemaReady = null;
function awaitSchema(_req, _res, next) {
  if (!schemaReady) schemaReady = bootstrapSchema();
  schemaReady
    .then(() => next())
    .catch((err) => {
      // Allow the next request to retry bootstrap after a transient failure.
      schemaReady = null;
      next(err);
    });
}
/** Login/refresh/me only need auth tables — full catch-up runs in the background. */
function awaitAuthSchema(_req, _res, next) {
  if (!authSchemaReady) authSchemaReady = bootstrapAuthSchema();
  authSchemaReady
    .then(() => next())
    .catch((err) => {
      // A rejected promise must not stick forever — otherwise every login stays 503.
      authSchemaReady = null;
      next(err);
    });
}

// Dynamic, auth-scoped JSON should not use Express ETags. Hashing large
// analytics payloads slows every response, and matching If-None-Match
// replies with 304 (empty body) which breaks the SPA fetch client.
app.set("etag", false);
app.set("trust proxy", resolveTrustProxy());

app.use(securityHeaders());
app.use(requestIdMiddleware);
app.use(requestLogMiddleware);
app.use(performanceMiddleware);

// Enable gzip/brotli compression for responses
app.use(compression({
  filter: (req, res) => {
    if (req.headers['x-no-compression']) {
      return false;
    }
    return compression.filter(req, res);
  },
  level: 6, // Balanced compression level
  threshold: 1024, // Only compress responses > 1KB
}));

const allowedOrigins = buildCorsAllowlist();

app.use(
  cors({
    origin(origin, callback) {
      if (isCorsOriginAllowed(origin, allowedOrigins)) {
        // Reflect the request origin so credentialed browsers accept Set-Cookie.
        return callback(null, origin || true);
      }
      return callback(null, false);
    },
    credentials: true,
    exposedHeaders: ["X-Request-Id", "X-API-Version"],
  })
);
app.use(cookieParser());
app.use(express.json({ limit: "2mb" }));

// Attach DataLoaders to each request for batching and caching
app.use(dataLoaderMiddleware);

app.use("/api", (_req, res, next) => {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.set("Pragma", "no-cache");
  // Current public surface is unversioned `/api/*` (= v1). Clients may rely on this header.
  res.set("X-API-Version", "1");
  next();
});

app.get("/api/health", async (req, res) => {
  const deep = req.query.deep === "1" || req.query.deep === "true";
  // Public probe: deep = DB ping only. Schema inventory is platform-admin only.
  const payload = await buildHealthPayload({ deep, includeSchema: false });
  res.status(payload.ok ? 200 : 503).json(payload);
});
app.use("/api/auth", awaitAuthSchema, authRouter);
app.use("/api", awaitSchema);
app.use("/api/users", usersRouter);
app.use("/api/classes", classesRouter);
app.use("/api/subjects", subjectsRouter);
app.use("/api/students", studentsRouter);
app.use("/api/exams", examsRouter);
app.use("/api/marks", marksRouter);
app.use("/api/registers", registersRouter);
app.use("/api/me/workspace", workspaceRouter);
app.use("/api/approvals", approvalsRouter);
app.use("/api/insights", insightsHomeRouter);
app.use("/api/mark-access", markAccessRouter);
app.use("/api/notifications", notificationsRouter);
app.use("/api/school", schoolRouter);
app.use("/api/schools", schoolsRouter);
app.use("/api/pilot-requests", pilotRequestsRouter);
app.use("/api/timetable", timetableRouter);
app.use("/api/platform", platformRouter);
app.use("/api/board", boardRouter);
app.use("/api/cpd", cpdRouter);
app.use("/api/hall-tickets", hallTicketsRouter);
app.use("/api/analytics", analyticsRouter);
app.use("/api/exports", exportsRouter);
app.use("/api/portal", portalRouter);
app.use("/api/answer-scripts", answerScriptsRouter);
app.use("/api/script-portal", scriptPortalRouter);
app.use("/api/monitoring", monitoringRouter);
app.use("/api/cron", cronRouter);

const clientErrorLimit = rateLimit({
  name: "client-errors",
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: "Too many error reports. Try again later.",
});

app.post("/api/client-errors", clientErrorLimit, async (req, res) => {
  const message = String(req.body?.message || "Browser error").slice(0, 500);
  const stack = String(req.body?.stack || "").slice(0, 2000);
  const path = String(req.body?.path || "").split("?")[0].slice(0, 200);
  const err = new Error(message);
  if (stack) err.stack = stack;
  captureException(err, { path, requestId: req.requestId, source: "browser" });
  try {
    await notifyIncident({
      requestId: req.requestId,
      summary: message,
      path,
    });
  } catch (notifyErr) {
    logger.warn("incident_alert_failed", { requestId: req.requestId, error: notifyErr?.message || String(notifyErr) });
  }
  res.status(202).json({ ok: true, requestId: req.requestId });
});

app.use("/api", (req, res) => {
  res.status(404).json({ error: "Not found" });
});

app.use((err, req, res, _next) => {
  const { status, body } = toErrorPayload(err);
  if (status >= 500) {
    captureException(err, { path: req?.originalUrl, requestId: req?.requestId });
    void notifyIncident({
      requestId: req?.requestId,
      summary: err?.message || "Server error",
      path: req?.originalUrl,
    }).catch((notifyErr) => {
      logger.warn("incident_alert_failed", { requestId: req?.requestId, error: notifyErr?.message || String(notifyErr) });
    });
  } else {
    logger.warn("request_error", { status, requestId: req?.requestId, error: body?.error || err?.message });
  }
  if (res.headersSent) return;
  res.status(status).json({ ...body, requestId: req?.requestId });
});

export default app;
