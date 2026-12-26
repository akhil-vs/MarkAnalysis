#!/usr/bin/env node
/**
 * Prove that an empty Postgres reaches a healthy API through migrations alone.
 *
 * Creates a sibling database, applies every migration, checks the contract,
 * starts the API, and reads GET /api/health?deep=1.
 *
 * Usage:
 *   DATABASE_URL=postgresql://…/marks npm run db:check-migrate
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import "dotenv/config";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHECK_DB = "marks_migrate_check";

function databaseUrl(name) {
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  return url.toString();
}

function run(cmd, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

function prismaOk(result) {
  if (result.code === 0) return true;
  try {
    const lines = `${result.stdout}\n${result.stderr}`.split("\n").reverse();
    for (const line of lines) {
      if (!line.includes('"ok"')) continue;
      const parsed = JSON.parse(line);
      if (parsed?.envelope?.ok === true || parsed?.ok === true) return true;
      if (parsed?.envelope?.ok === false) return false;
    }
  } catch {
    /* the exit code decides */
  }
  return false;
}

async function recreateDatabase() {
  const admin = new pg.Client({ connectionString: databaseUrl("postgres") });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${CHECK_DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${CHECK_DB}`);
  } finally {
    await admin.end();
  }
}

async function waitForHealth(port, child) {
  const deadline = Date.now() + 40_000;
  let last = "";
  while (Date.now() < deadline) {
    if (child.exitCode != null) throw new Error(`API exited ${child.exitCode} before health answered`);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health?deep=1`);
      const body = await res.json();
      if (res.ok && body?.ok && body?.db?.ok) return body;
      last = `${res.status} ${JSON.stringify(body)}`;
    } catch (err) {
      last = err.message;
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error(`API did not become healthy: ${last}`);
}

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is required");
    process.exit(1);
  }

  await recreateDatabase();
  const url = databaseUrl(CHECK_DB);
  const env = { ...process.env, DATABASE_URL: url };

  console.log(`Migrating empty database ${CHECK_DB}…`);
  let result = await run("npx", ["prisma", "db", "migrate"], env);
  if (!prismaOk(result)) {
    console.error(result.stdout || result.stderr);
    process.exit(result.code || 1);
  }
  result = await run("npx", ["prisma", "db", "verify"], env);
  if (!prismaOk(result)) {
    console.error(result.stdout || result.stderr);
    process.exit(result.code || 1);
  }

  const port = 4010;
  const child = spawn(process.execPath, ["src/index.js"], {
    cwd: root,
    env: {
      ...env,
      PORT: String(port),
      JWT_SECRET: process.env.JWT_SECRET || "migrate-check-secret",
      CLIENT_ORIGIN: "http://127.0.0.1",
      COOKIE_SECURE: "false",
      RATE_LIMIT_STORE: "memory",
      ENABLE_BACKGROUND_JOBS: "false",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (chunk) => {
    logs += String(chunk);
  });
  child.stderr.on("data", (chunk) => {
    logs += String(chunk);
  });

  try {
    const health = await waitForHealth(port, child);
    console.log(
      `Empty database migrated and API healthy (db ${health.db.latencyMs}ms, migrations ${health.migrations?.mode || "n/a"}).`
    );
  } catch (err) {
    console.error(err.message);
    console.error(logs.slice(-2000));
    process.exitCode = 1;
  } finally {
    child.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
