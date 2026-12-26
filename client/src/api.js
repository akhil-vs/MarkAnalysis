import { loginUrl } from "./lib/loginReturn.js";

const SESSION_KEY = "sma_session";

/** Soft flag so the SPA knows a cookie session may exist (cookies themselves are httpOnly). */
export function hasSessionHint() {
  return sessionStorage.getItem(SESSION_KEY) === "1";
}

export function setSessionHint(on) {
  if (on) sessionStorage.setItem(SESSION_KEY, "1");
  else sessionStorage.removeItem(SESSION_KEY);
}

/** @deprecated Prefer cookie sessions; kept so older code paths clear any leftover bearer token. */
export function getToken() {
  return null;
}

/** @deprecated Prefer cookie sessions. */
export function setToken(_token) {
  // no-op — access/refresh tokens live in httpOnly cookies
}

/** While optimistic login paints a cached shell, 401s must not bounce to /login. */
let optimisticAuth = false;
export function setOptimisticAuth(on) {
  optimisticAuth = Boolean(on);
}
export function isOptimisticAuth() {
  return optimisticAuth;
}


/** Short-lived GET cache for catalogs + Deep Insight analytics. */
const catalogCache = new Map();
const catalogInflight = new Map();
const CATALOG_TTL_MS = 60_000;
const INSIGHT_TTL_MS = 45_000;
const CATALOG_PATHS = [
  "/api/classes",
  "/api/exams",
  "/api/subjects",
  "/api/users",
  "/api/school",
  "/api/timetable/periods",
];

function cacheMeta(path) {
  const base = path.split("?")[0];
  if (CATALOG_PATHS.includes(base)) return { key: path, ttl: CATALOG_TTL_MS };
  if (base.startsWith("/api/analytics/insights/")) return { key: path, ttl: INSIGHT_TTL_MS };
  if (
    base === "/api/analytics/school" ||
    base === "/api/analytics/teacher" ||
    base === "/api/analytics/coordinator" ||
    base === "/api/analytics/classes-overview" ||
    base === "/api/analytics/subjects-overview" ||
    base === "/api/analytics/staff" ||
    base === "/api/analytics/pending-uploads" ||
    base === "/api/analytics/awaiting-approvals" ||
    base === "/api/registers" ||
    base.startsWith("/api/analytics/class/") ||
    base.startsWith("/api/analytics/student/") ||
    base.startsWith("/api/analytics/staff/") ||
    base.startsWith("/api/analytics/compare/")
  ) {
    return { key: path, ttl: INSIGHT_TTL_MS };
  }
  if (
    base === "/api/notifications" ||
    base === "/api/notifications/unread-count" ||
    base === "/api/mark-access/count"
  ) {
    return { key: path, ttl: 15_000 };
  }
  if (base === "/api/timetable/teachers" || base.startsWith("/api/timetable/teachers/")) {
    return { key: path, ttl: 30_000 };
  }
  return null;
}

export function invalidateApiCache(prefix = "") {
  for (const key of [...catalogCache.keys()]) {
    if (!prefix || key.startsWith(prefix)) catalogCache.delete(key);
  }
  for (const key of [...catalogInflight.keys()]) {
    if (!prefix || key.startsWith(prefix)) catalogInflight.delete(key);
  }
}

function invalidateForMutation(path) {
  if (path.startsWith("/api/classes") || path.startsWith("/api/students")) {
    invalidateApiCache("/api/classes");
    invalidateApiCache("/api/analytics/insights");
  }
  if (path.startsWith("/api/exams")) {
    invalidateApiCache("/api/exams");
    invalidateApiCache("/api/analytics/insights");
  }
  if (path.startsWith("/api/subjects")) {
    invalidateApiCache("/api/subjects");
    invalidateApiCache("/api/analytics/insights");
  }
  if (path.startsWith("/api/users")) {
    invalidateApiCache("/api/users");
    if (path.includes("/transfer") || path.includes("/clear-classes")) {
      invalidateApiCache("/api/classes");
      invalidateApiCache("/api/timetable/periods");
      invalidateApiCache("/api/analytics/insights");
    }
  }
  if (path.startsWith("/api/school")) {
    invalidateApiCache("/api/school");
    invalidateApiCache("/api/analytics/insights");
  }
  if (path.startsWith("/api/timetable/periods") || path.startsWith("/api/timetable/entries")) {
    invalidateApiCache("/api/timetable/periods");
  }
  if (path.startsWith("/api/marks") || path.startsWith("/api/mark-access")) {
    invalidateApiCache("/api/analytics/");
    invalidateApiCache("/api/registers");
  }
  if (path.startsWith("/api/notifications")) {
    invalidateApiCache("/api/notifications");
  }
  if (path.startsWith("/api/timetable")) {
    invalidateApiCache("/api/timetable/teachers");
    invalidateApiCache("/api/timetable/periods");
  }
}

let refreshPromise = null;

let sessionEnding = false;
/** True once the browser is on its way to sign-in, so pages must not hold it up with a prompt. */
export function isSessionEnding() {
  return sessionEnding;
}

function goToLogin() {
  sessionEnding = true;
  window.location.assign(loginUrl(`${window.location.pathname}${window.location.search}`));
}

/**
 * "ok" when the cookies are fresh, "expired" when the person must sign in again, and
 * "unavailable" when the server could not say (busy, offline). Only "expired" may end the session.
 */
export async function renewSession() {
  return tryRefreshSession();
}

async function tryRefreshSession() {
  if (!refreshPromise) {
    refreshPromise = fetch("/api/auth/refresh", {
      method: "POST",
      credentials: "include",
      cache: "no-store",
    })
      .then(async (res) => {
        if (res.status === 409) {
          // Another tab renewed the shared cookies; give its response time to land.
          await sleep(300);
        } else if (!res.ok) {
          if (res.status !== 401 && res.status !== 403) return "unavailable";
          setSessionHint(false);
          return "expired";
        }
        setSessionHint(true);
        return "ok";
      })
      .catch(() => "unavailable")
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

function sessionCheckFailure() {
  const err = new Error("We could not confirm your sign-in. Nothing on this page is lost. Try again in a moment.");
  err.status = 0;
  err.code = "SESSION_CHECK_FAILED";
  return err;
}

function networkFailure(err) {
  const failed = new Error(
    err?.name === "AbortError"
      ? "Request was cancelled"
      : "Could not reach the server. Check your connection and try again."
  );
  failed.status = 0;
  failed.cause = err;
  return failed;
}

function errorFromBody(data, status, fallback) {
  const err = new Error(data?.error || fallback);
  err.status = status;
  err.data = data;
  if (data?.code) err.code = data.code;
  return err;
}

async function parseResponseBody(res) {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw errorFromBody(
      {},
      res.status,
      res.ok
        ? "Invalid response from server"
        : res.status === 504 || res.status === 503
          ? "Request timed out — try again"
          : "Request failed"
    );
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function headersFromXhr(xhr) {
  const headers = new Headers();
  const raw = xhr.getAllResponseHeaders();
  if (!raw) return headers;
  for (const line of raw.trim().split(/[\r\n]+/)) {
    const index = line.indexOf(":");
    if (index <= 0) continue;
    headers.append(line.slice(0, index).trim(), line.slice(index + 1).trim());
  }
  return headers;
}

/** Form uploads use XHR so the caller can show byte progress. Fetch has no upload progress. */
function xhrFormUpload(path, { method = "POST", body, headers, onUploadProgress }) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, path);
    xhr.withCredentials = true;
    for (const [key, value] of Object.entries(headers || {})) {
      if (value == null || key.toLowerCase() === "content-type") continue;
      xhr.setRequestHeader(key, value);
    }
    xhr.upload.onprogress = (event) => {
      onUploadProgress({
        loaded: event.loaded,
        total: event.lengthComputable ? event.total : 0,
      });
    };
    xhr.onload = () => {
      resolve(new Response(xhr.responseText ?? "", {
        status: xhr.status,
        statusText: xhr.statusText,
        headers: headersFromXhr(xhr),
      }));
    };
    xhr.onerror = () => reject(new TypeError("Failed to fetch"));
    xhr.onabort = () => reject(new DOMException("The operation was aborted.", "AbortError"));
    xhr.send(body);
  });
}

async function request(path, { method = "GET", body, headers, onUploadProgress } = {}, { refreshes = 2, rateLimitRetry = true } = {}) {
  const isForm = typeof FormData !== "undefined" && body instanceof FormData;
  const trackUpload = isForm && typeof onUploadProgress === "function" && typeof XMLHttpRequest !== "undefined";
  let res;
  try {
    res = trackUpload
      ? await xhrFormUpload(path, { method, body, headers, onUploadProgress })
      : await fetch(path, {
          method,
          cache: "no-store",
          credentials: "include",
          headers: {
            ...(isForm ? {} : { "Content-Type": "application/json" }),
            ...headers,
          },
          body: body == null ? undefined : isForm ? body : JSON.stringify(body),
        });
  } catch (err) {
    throw networkFailure(err);
  }

  if (
    res.status === 401 &&
    refreshes > 0 &&
    path !== "/api/auth/login" &&
    path !== "/api/auth/refresh" &&
    path !== "/api/auth/logout" &&
    path !== "/api/auth/signup" &&
    !path.startsWith("/api/schools/")
  ) {
    if (optimisticAuth) {
      const err = new Error("Session not ready");
      err.status = 401;
      throw err;
    }
    const refreshed = await tryRefreshSession();
    if (refreshed === "ok") {
      return request(path, { method, body, headers, onUploadProgress }, { refreshes: refreshes - 1, rateLimitRetry });
    }
    if (refreshed === "unavailable") throw sessionCheckFailure();
    if (!path.startsWith("/api/auth")) goToLogin();
  }

  // One short retry on analytics rate limits when the window resets soon.
  if (res.status === 429 && rateLimitRetry && method === "GET") {
    const resetSec = Number(res.headers.get("x-ratelimit-reset") || 0);
    const retryAfter = Number(res.headers.get("retry-after") || 0);
    const waitMs = retryAfter > 0
      ? Math.min(retryAfter * 1000, 4000)
      : resetSec > 0
        ? Math.min(Math.max(0, resetSec * 1000 - Date.now()), 4000)
        : 750;
    if (waitMs > 0 && waitMs <= 4000) {
      await sleep(waitMs);
      return request(path, { method, body, headers, onUploadProgress }, { refreshes, rateLimitRetry: false });
    }
  }

  if (res.status === 304) {
    const err = new Error("Stale cached response");
    err.status = 304;
    throw err;
  }

  const data = await parseResponseBody(res);
  if (!res.ok) throw errorFromBody(data, res.status, "Request failed");

  if (method !== "GET") invalidateForMutation(path);
  return data;
}

export async function api(path, { method = "GET", body, headers, onUploadProgress } = {}) {
  const meta = method === "GET" ? cacheMeta(path) : null;
  if (meta) {
    const hit = catalogCache.get(meta.key);
    if (hit && Date.now() < hit.expires) return hit.data;
    const pending = catalogInflight.get(meta.key);
    if (pending) return pending;
  }

  const run = request(path, { method, body, headers, onUploadProgress });

  if (meta) {
    catalogInflight.set(meta.key, run);
    try {
      const data = await run;
      catalogCache.set(meta.key, { data, expires: Date.now() + meta.ttl });
      return data;
    } finally {
      catalogInflight.delete(meta.key);
    }
  }

  return run;
}


export async function download(path, filename, { refreshes = 2 } = {}) {
  let res;
  try {
    res = await fetch(path, {
      cache: "no-store",
      credentials: "include",
    });
  } catch (err) {
    throw networkFailure(err);
  }
  if (res.status === 401) {
    const refreshed = refreshes > 0 ? await tryRefreshSession() : "expired";
    if (refreshed === "ok") return download(path, filename, { refreshes: refreshes - 1 });
    if (refreshed === "unavailable") throw sessionCheckFailure();
    goToLogin();
    throw new Error("Unauthorized");
  }
  if (!res.ok) {
    const data = await parseResponseBody(res).catch(() => ({}));
    throw errorFromBody(data, res.status, "Download failed");
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
