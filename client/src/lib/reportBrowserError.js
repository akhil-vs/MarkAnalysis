/** Send a browser crash to the API so it is logged with a request id. */
export function reportBrowserError(error, { path } = {}) {
  const message = String(error?.message || error || "Browser error").slice(0, 500);
  const stack = String(error?.stack || "").slice(0, 2000);
  const page = String(path || (typeof location !== "undefined" ? location.pathname : ""))
    .split("?")[0]
    .slice(0, 200);
  return fetch("/api/client-errors", {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message, stack, path: page }),
    keepalive: true,
  }).catch(() => null);
}

export function installBrowserErrorReporting() {
  if (typeof window === "undefined" || window.__termlensErrorReporting) return;
  window.__termlensErrorReporting = true;
  window.addEventListener("error", (event) => {
    reportBrowserError(event.error || event.message);
  });
  window.addEventListener("unhandledrejection", (event) => {
    reportBrowserError(event.reason || "Unhandled rejection");
  });
}
