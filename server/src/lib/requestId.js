import { randomUUID } from "node:crypto";

const REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;

export function readRequestId(value) {
  const raw = String(value || "").trim();
  return REQUEST_ID.test(raw) ? raw : null;
}

/** Attach a request id to the request and the response. */
export function requestIdMiddleware(req, res, next) {
  const requestId = readRequestId(req.headers["x-request-id"]) || randomUUID();
  req.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);
  next();
}
