/**
 * Rate limiter for auth and other sensitive writes.
 * Uses Postgres when a database URL is set (shared across serverless instances);
 * falls back to per-process memory for unit tests / local without a DB.
 */
import { clientIp } from "./clientIp.js";
import { hasDatabaseUrl } from "./databaseUrl.js";
import { prisma } from "./prisma.js";
import { isProductionLike } from "./ensurePlatformAdmin.js";

const memoryHits = new Map();
/** Share of requests that also clear expired rows, so the table cannot grow for ever. */
const EXPIRED_SWEEP_CHANCE = 0.005;

/** Production store failures stay closed. Local and tests fall back to memory. */
export function rateLimitOnStoreError(env = process.env) {
  if (env.RATE_LIMIT_FAIL_OPEN === "true") return "memory";
  if (isProductionLike(env)) return "closed";
  return "memory";
}

function useDatabaseStore() {
  if (process.env.RATE_LIMIT_STORE === "memory") return false;
  if (process.env.RATE_LIMIT_STORE === "database") return true;
  return hasDatabaseUrl();
}

function pruneMemory(now) {
  if (memoryHits.size < 500) return;
  for (const [key, entry] of memoryHits) {
    if (entry.resetAt <= now) memoryHits.delete(key);
  }
}

function consumeMemory(key, windowMs) {
  const now = Date.now();
  pruneMemory(now);
  let entry = memoryHits.get(key);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + windowMs };
    memoryHits.set(key, entry);
  }
  entry.count += 1;
  return { count: entry.count, resetAt: entry.resetAt };
}

async function consumeDatabase(key, windowMs) {
  const now = new Date();
  const resetAt = new Date(now.getTime() + windowMs);
  const rows = await prisma.$queryRaw`
    INSERT INTO "RateLimitBucket" ("key", "count", "resetAt")
    VALUES (${key}, 1, ${resetAt})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE
        WHEN "RateLimitBucket"."resetAt" <= ${now} THEN 1
        ELSE "RateLimitBucket"."count" + 1
      END,
      "resetAt" = CASE
        WHEN "RateLimitBucket"."resetAt" <= ${now} THEN ${resetAt}
        ELSE "RateLimitBucket"."resetAt"
      END
    RETURNING "count", "resetAt"
  `;
  if (Math.random() < EXPIRED_SWEEP_CHANCE) {
    await prisma.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "resetAt" <= ${now}`;
  }
  const row = rows?.[0];
  return {
    count: Number(row?.count) || 1,
    resetAt: row?.resetAt ? new Date(row.resetAt).getTime() : resetAt.getTime(),
  };
}

/** Count one hit. Throws when production has no shared store, because per-process counts reset per instance. */
async function consume(key, windowMs) {
  if (!useDatabaseStore()) return consumeMemory(key, windowMs);
  try {
    return await consumeDatabase(key, windowMs);
  } catch (err) {
    if (rateLimitOnStoreError() === "closed") {
      console.error("rateLimit database store failed:", err?.message || err);
      const closed = new Error("Request protection is unavailable. Try again shortly.");
      closed.status = 503;
      closed.code = "RATE_LIMIT_UNAVAILABLE";
      closed.expose = true;
      throw closed;
    }
    console.warn("rateLimit database store failed; using memory:", err?.message || err);
    return consumeMemory(key, windowMs);
  }
}

/** Give hits back: one, or all of them when `all` is set. */
async function release(key, { all = false } = {}) {
  const entry = memoryHits.get(key);
  if (all) memoryHits.delete(key);
  else if (entry) entry.count = Math.max(0, entry.count - 1);
  if (!useDatabaseStore()) return;
  try {
    if (all) await prisma.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "key" = ${key}`;
    else await prisma.$executeRaw`UPDATE "RateLimitBucket" SET "count" = GREATEST("count" - 1, 0) WHERE "key" = ${key}`;
  } catch (err) {
    // The hit stays counted, which is the safe direction.
    console.warn("rateLimit release failed:", err?.message || err);
  }
}

/**
 * Limit wrong guesses. Take an attempt before checking the secret, so parallel guesses all count,
 * then `refund` or `clear` it once the guess turns out to be right.
 */
export function attemptLimit({ name, windowMs = 15 * 60 * 1000, max }) {
  const keyFor = (id) => `${name}|${id}`;
  return {
    async take(id) {
      const entry = await consume(keyFor(id), windowMs);
      return entry.count <= max;
    },
    refund: (id) => release(keyFor(id)),
    clear: (id) => release(keyFor(id), { all: true }),
  };
}

/** One person when signed in. A whole school can share an address, so that is only the fallback. */
export function callerKey(req) {
  return req.user?.userId ? `user:${req.user.userId}` : `ip:${clientIp(req) || "unknown"}`;
}

/** `name` keeps each limit's count apart from every other limit's. */
export function rateLimit({
  name,
  windowMs = 15 * 60 * 1000,
  max = 30,
  keyFn = callerKey,
  message = "Too many attempts. Try again later.",
}) {
  if (!name) throw new Error("rateLimit needs a name");
  return async function rateLimitMiddleware(req, res, next) {
    const key = `${name}|${keyFn(req) || "unknown"}`;
    let entry;
    try {
      entry = await consume(key, windowMs);
    } catch (err) {
      if (err.code !== "RATE_LIMIT_UNAVAILABLE") throw err;
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    const remaining = Math.max(0, max - entry.count);
    res.setHeader("X-RateLimit-Limit", String(max));
    res.setHeader("X-RateLimit-Remaining", String(remaining));
    res.setHeader("X-RateLimit-Reset", String(Math.ceil(entry.resetAt / 1000)));
    if (entry.count > max) {
      return res.status(429).json({ error: message, code: "RATE_LIMITED" });
    }
    return next();
  };
}

export function authAttemptKey(req) {
  const body = req.body || {};
  const identity = String(body.email || body.schoolId || "")
    .trim()
    .toLowerCase();
  const ip = clientIp(req);
  return `${ip}|${identity}`;
}

/** Test helper: clear in-memory buckets between cases. */
export function _resetRateLimitMemoryForTests() {
  memoryHits.clear();
}
