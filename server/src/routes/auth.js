import { Router } from "express";
import jwt from "jsonwebtoken";
import { prisma } from "../lib/prisma.js";
import { parseEmail } from "../lib/numbers.js";
import {
  auth,
  authAllowPasswordChange,
  authAllowPlatformMfaSetup,
  invalidateLiveStaffUserCache,
  platformAdminMfaRequired,
  publicUser,
  resolveOptionalStaffUser,
  signToken,
} from "../middleware/auth.js";
import { attemptLimit, authAttemptKey, rateLimit } from "../lib/rateLimit.js";
import {
  clearAuthCookies,
  createRefreshSession,
  hashRefreshToken,
  REFRESH_COOKIE,
  revokeAllRefreshSessions,
  revokeRefreshSession,
  rotateRefreshSession,
  setAccessCookie,
  setRefreshCookie,
} from "../lib/authCookies.js";
import { clientIp } from "../lib/clientIp.js";
import { findSchoolByJoinCode } from "../lib/school.js";
import { normalizeJoinCode } from "../lib/schoolIdentity.js";
import { runWithoutTenant, runWithTenant } from "../lib/tenant.js";
import { logActivity } from "../lib/activityAudit.js";
import {
  consumeRecoveryCode,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  totpAuthUrl,
  verifyTotp,
} from "../lib/totp.js";
import { ensureAuthSchema, resetAuthSchemaEnsure } from "../lib/ensureSchema.js";
import { isSchemaDriftError } from "../lib/httpErrors.js";
import { hashPassword, isBlockedProductionPassword, validatePasswordPolicy, verifyPassword } from "../lib/password.js";
import {
  buildHomeDashboardForLogin,
  homeDashboardPath,
} from "../lib/homeDashboard.js";
import { publicWorkspace, resolveWorkspace } from "../lib/workspace.js";
import { ensureUserWorkspaceColumn } from "../lib/ensureSchema.js";
import { capabilitiesForUser } from "../lib/capabilities.js";
import { encryptSecret, tryDecryptSecret } from "../lib/secretCrypto.js";
import {
  completePasswordReset,
  PASSWORD_RESET_REQUEST_MESSAGE,
  requestPasswordReset,
} from "../lib/passwordReset.js";

function mfaPlainSecret(user) {
  if (!user?.mfaSecret) return null;
  return tryDecryptSecret(user.mfaSecret);
}

export const authRouter = Router();

const authWriteLimit = rateLimit({
  name: "auth",
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyFn: authAttemptKey,
  message: "Too many sign-in attempts. Try again in a few minutes.",
});

/**
 * A whole school shares one address and every open tab refreshes, so count per session.
 * Refresh tokens cannot be guessed, which makes an address limit unnecessary here.
 */
const passwordChangeLimit = rateLimit({
  name: "password-change",
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: "Too many password attempts. Try again in a few minutes.",
});

const passwordResetLimit = rateLimit({
  name: "password-reset",
  windowMs: 15 * 60 * 1000,
  max: 8,
  message: "Too many reset attempts. Try again in a few minutes.",
});

const refreshLimit = rateLimit({
  name: "refresh",
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyFn: (req) => hashRefreshToken(req.cookies?.[REFRESH_COOKIE] || "none"),
  message: "Too many session checks. Try again in a few minutes.",
});

/** Wrong codes for one account, wherever they come from. */
const mfaAttempts = attemptLimit({ name: "mfa", max: 5 });
/** Wrong passwords from one address across all accounts. High enough for a school sharing a connection. */
const failedLogins = attemptLimit({ name: "failed-login", max: 60 });

/** Fields needed for login / session — avoid selecting live-ops columns on the auth hot path. */
const SCHOOL_AUTH_SELECT = { id: true, name: true, slug: true, status: true };

const USER_SESSION_INCLUDE = {
  tenant: { select: SCHOOL_AUTH_SELECT },
  assignments: { include: { classSection: true, subject: true } },
  classTeacherOf: {
    select: { id: true, className: true, section: true },
    orderBy: [{ className: "asc" }, { section: "asc" }],
  },
};

function formatClassTeacherOf(rows) {
  return rows.map((c) => ({
    id: c.id,
    className: c.className,
    section: c.section,
    label: `${c.className}-${c.section}`,
  }));
}

function formatSessionPayload(user, { features, workspace } = {}) {
  const featureList = features || [];
  return {
    user: publicUser(user),
    assignments: user.assignments || [],
    classTeacherOf: formatClassTeacherOf(user.classTeacherOf || []),
    features: features || undefined,
    workspace: workspace || undefined,
    capabilities: capabilitiesForUser(user, featureList),
  };
}

async function loadSchoolFeatureContext(tenantId) {
  if (!tenantId) return { customRoles: [], roleFeatureAccess: null, optionalModules: null };
  try {
    const school = await prisma.school.findUnique({
      where: { id: tenantId },
      select: { customStaffRoles: true, roleFeatureAccess: true, optionalModules: true },
    });
    const { normalizeCustomStaffRoles } = await import("../lib/staffRoles.js");
    return {
      customRoles: normalizeCustomStaffRoles(school?.customStaffRoles),
      roleFeatureAccess: school?.roleFeatureAccess || null,
      optionalModules: school?.optionalModules || null,
    };
  } catch (err) {
    // Auth catch-up should have added these columns; if a race still surfaces SCHEMA_DRIFT,
    // fall back to defaults so login /me / staff edit are not hard-blocked.
    if (err?.code === "SCHEMA_DRIFT" || err?.code === "42703") {
      return { customRoles: [], roleFeatureAccess: null, optionalModules: null };
    }
    throw err;
  }
}

async function loadUserSession(userId) {
  // Prisma selects every User scalar (including workspace). Ensure the column exists
  // before findUnique so a lagging migrate cannot surface SCHEMA_DRIFT on login /me.
  await ensureUserWorkspaceColumn();
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: USER_SESSION_INCLUDE,
  });
  if (!user) return null;
  const { featuresForUser } = await import("../lib/roleFeatures.js");
  const ctx = await loadSchoolFeatureContext(user.tenantId);
  const features = featuresForUser(
    { role: user.role, roleTitle: user.roleTitle },
    ctx
  );
  let workspace;
  if (user.role !== "PLATFORM_ADMIN" && user.tenantId) {
    try {
      const resolved = await resolveWorkspace({
        userId: user.id,
        stored: user.workspace,
      });
      workspace = publicWorkspace(resolved);
    } catch {
      workspace = { examId: null, schoolSection: "ALL", exam: null };
    }
  }
  return formatSessionPayload(user, { features, workspace });
}

/** Overlap bcrypt with session + budgeted dashboard (discarded if password fails). */
async function prefetchLoginBundle(user) {
  const dashPath = homeDashboardPath(user.role);
  if (user.role === "PLATFORM_ADMIN") {
    const session = await runWithoutTenant(() => loadUserSession(user.id));
    return { session, dashboard: null, dashboardPath: null };
  }
  if (!user.tenantId) {
    return { session: null, dashboard: null, dashboardPath: dashPath };
  }
  return runWithTenant(user.tenantId, async () => {
    const [session, dashboard] = await Promise.all([
      loadUserSession(user.id),
      // Soft budget: never stall login on a cold principal/teacher build.
      dashPath ? buildHomeDashboardForLogin(user) : Promise.resolve(null),
    ]);
    return { session, dashboard, dashboardPath: dashPath };
  });
}

async function establishSession(req, res, user, prefetched = null) {
  const access = signToken(user);
  const dashPath = prefetched?.dashboardPath ?? homeDashboardPath(user.role);
  const [refresh, session, dashboard] = await Promise.all([
    createRefreshSession(user.id, { userAgent: req.get("user-agent") }),
    prefetched?.session
      ? Promise.resolve(prefetched.session)
      : loadUserSession(user.id),
    // Dashboard embed is best-effort under LOGIN_DASHBOARD_BUDGET_MS.
    // If the login prefetch timed out (dashboard: null), do not block the
    // response on a full rebuild — SPA has dashboardPath + prefetchDashboard.
    // Paths without a prefetch bundle (e.g. MFA) still use the soft budget.
    prefetched && "dashboard" in prefetched
      ? Promise.resolve(prefetched.dashboard)
      : dashPath
        ? buildHomeDashboardForLogin(user).catch(() => null)
        : Promise.resolve(null),
  ]);
  setAccessCookie(res, access);
  setRefreshCookie(res, refresh.raw);

  if (session) {
    return {
      ...session,
      ...(dashPath ? { dashboardPath: dashPath } : {}),
      ...(dashboard ? { dashboard } : {}),
    };
  }

  const school =
    user.tenant ||
    (user.tenantId
      ? await runWithoutTenant(() =>
          prisma.school.findUnique({
            where: { id: user.tenantId },
            select: SCHOOL_AUTH_SELECT,
          })
        )
      : null);
  return {
    user: publicUser(user, school),
    assignments: [],
    classTeacherOf: [],
    ...(dashPath ? { dashboardPath: dashPath } : {}),
    ...(dashboard ? { dashboard } : {}),
  };
}

async function assertSchoolActive(school) {
  if (!school) {
    const err = new Error("School not found");
    err.status = 404;
    throw err;
  }
  if (school.status === "SUSPENDED") {
    const err = new Error("This school is suspended");
    err.status = 403;
    throw err;
  }
  return school;
}

authRouter.post("/signup", authWriteLimit, async (req, res) => {
  const { name, email, schoolId, password, role, joinCode } = req.body || {};
  if (!name || !String(name).trim()) {
    return res.status(400).json({ error: "Name is required" });
  }
  if (!password) {
    return res.status(400).json({ error: "Password is required" });
  }
  {
    const policyError = validatePasswordPolicy(password);
    if (policyError) return res.status(400).json({ error: policyError });
  }
  if (!email && !schoolId) {
    return res.status(400).json({ error: "Provide an email or school ID" });
  }
  let normalizedEmail = null;
  if (email) {
    const parsedEmail = parseEmail(email, { required: true });
    if (parsedEmail.error) return res.status(400).json({ error: parsedEmail.error });
    normalizedEmail = parsedEmail.value;
  }
  const allowed = ["TEACHER", "EXAM_COORDINATOR"];
  if (role === "PRINCIPAL") {
    return res.status(403).json({ error: "Principal accounts cannot be requested via public signup" });
  }
  const chosenRole = allowed.includes(role) ? role : "TEACHER";

  const code = normalizeJoinCode(joinCode);
  if (!code) {
    return res.status(400).json({ error: "Enter your school’s join code" });
  }
  const school = await findSchoolByJoinCode(code);
  if (!school) return res.status(404).json({ error: "Unknown school join code" });
  try {
    await assertSchoolActive(school);
  } catch (err) {
    return res.status(err.status || 403).json({ error: err.message });
  }

  if (normalizedEmail) {
    const exists = await runWithoutTenant(() => prisma.user.findUnique({ where: { email: normalizedEmail } }));
    if (exists) {
      return res.status(409).json({ error: "Could not create this account with the details provided" });
    }
  }
  if (schoolId) {
    const exists = await runWithTenant(school.id, () =>
      prisma.user.findFirst({ where: { schoolId } })
    );
    if (exists) {
      return res.status(409).json({ error: "Could not create this account with the details provided" });
    }
  }

  const passwordHash = await hashPassword(password);
  let user;
  try {
    user = await runWithTenant(school.id, () =>
      prisma.user.create({
        data: {
          name,
          email: normalizedEmail || null,
          schoolId: schoolId || null,
          passwordHash,
          role: chosenRole,
          status: "PENDING",
          mustChangePassword: false,
        },
      })
    );
  } catch (err) {
    if (err?.code === "P2002" || err?.code === "23505") {
      return res.status(409).json({ error: "Could not create this account with the details provided" });
    }
    throw err;
  }

  return res.status(201).json({
    user: publicUser(user, school),
    message: "Account pending principal approval",
  });
});

authRouter.post("/forgot-password", passwordResetLimit, async (req, res) => {
  const parsed = parseEmail(req.body?.email, { required: true });
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  try {
    await requestPasswordReset(parsed.value);
  } catch (err) {
    console.error("password reset request failed", err?.message || err);
  }
  res.json({ ok: true, message: PASSWORD_RESET_REQUEST_MESSAGE });
});

authRouter.post("/reset-password", passwordResetLimit, async (req, res) => {
  try {
    await completePasswordReset({
      token: req.body?.token,
      password: req.body?.password,
    });
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error("password reset failed", err?.message || err);
    return res.status(status).json({
      error: status >= 500 ? "Could not reset the password" : err.message,
    });
  }
  res.json({ ok: true, message: "Password updated. Sign in with the new password." });
});

authRouter.post("/login", authWriteLimit, async (req, res) => {
  const { email, schoolId, password, joinCode } = req.body || {};
  if (!password || (!email && !schoolId)) {
    return res.status(400).json({ error: "Credentials are required" });
  }

  let normalizedEmail = null;
  if (email) {
    const parsedEmail = parseEmail(email, { required: true });
    if (parsedEmail.error) return res.status(400).json({ error: parsedEmail.error });
    normalizedEmail = parsedEmail.value;
  }

  async function lookupUser() {
    return runWithoutTenant(async () => {
      if (normalizedEmail) return prisma.user.findUnique({ where: { email: normalizedEmail } });
      const matches = await prisma.user.findMany({ where: { schoolId } });
      if (!matches.length) return null;
      if (matches.length === 1) return matches[0];
      const code = normalizeJoinCode(joinCode);
      if (!code) {
        const err = new Error("Enter your school join code to sign in with this staff ID");
        err.status = 400;
        err.code = "JOIN_CODE_REQUIRED";
        throw err;
      }
      const school = await prisma.school.findUnique({
        where: { joinCode: code },
        select: SCHOOL_AUTH_SELECT,
      });
      if (!school) return null;
      return matches.find((row) => row.tenantId === school.id) || null;
    });
  }

  const address = clientIp(req);
  if (!(await failedLogins.take(address))) {
    return res.status(429).json({
      error: "Too many failed sign-ins from this connection. Try again in a few minutes.",
      code: "RATE_LIMITED",
    });
  }

  let user;
  try {
    user = await lookupUser();
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message, code: err.code });
    if (isSchemaDriftError(err)) {
      // Auth ensure may have been memoized after a swallowed/partial catch-up; retry once.
      resetAuthSchemaEnsure();
      await ensureAuthSchema();
      try {
        user = await lookupUser();
      } catch (retryErr) {
        if (retryErr.status) {
          return res.status(retryErr.status).json({ error: retryErr.message, code: retryErr.code });
        }
        throw retryErr;
      }
    } else {
      throw err;
    }
  }

  if (!user) {
    return res.status(401).json({ error: "Invalid credentials" });
  }

  // Overlap password verify with session + cache-backed dashboard load.
  const [passwordOk, prefetched] = await Promise.all([
    verifyPassword(password, user.passwordHash),
    prefetchLoginBundle(user).catch(() => ({ session: null, dashboard: null, dashboardPath: homeDashboardPath(user.role) })),
  ]);
  if (!passwordOk) {
    return res.status(401).json({ error: "Invalid credentials" });
  }
  await failedLogins.refund(address);
  if (isBlockedProductionPassword(password)) {
    return res.status(403).json({
      error: "This password is not allowed on a production host. Reset it before signing in.",
      code: "PASSWORD_BLOCKED",
    });
  }

  if (user.role === "PLATFORM_ADMIN") {
    if (user.status !== "ACTIVE") {
      return res.status(403).json({ error: "Account was rejected" });
    }
    if (user.mfaEnabled && user.mfaSecret) {
      return res.json(issueMfaChallenge(user));
    }
    const session = await runWithoutTenant(() => establishSession(req, res, user, prefetched));
    if (platformAdminMfaRequired() && !user.mfaEnabled) {
      return res.json({ ...session, mfaSetupRequired: true });
    }
    return res.json(session);
  }

  const school = await runWithoutTenant(() =>
    prisma.school.findUnique({ where: { id: user.tenantId }, select: SCHOOL_AUTH_SELECT })
  );
  try {
    await assertSchoolActive(school);
  } catch (err) {
    return res.status(err.status || 403).json({ error: err.message });
  }

  if (user.status === "PENDING") {
    return res.status(403).json({
      error: "Account pending principal approval",
      user: publicUser(user, school),
    });
  }
  if (user.status === "REJECTED") {
    return res.status(403).json({ error: "Account was rejected" });
  }
  if (user.status !== "ACTIVE") {
    return res.status(403).json({ error: "This account is no longer active. Contact your school office." });
  }

  if (user.mfaEnabled && user.mfaSecret) {
    return res.json(issueMfaChallenge(user));
  }

  return res.json(await runWithTenant(user.tenantId, () => establishSession(req, res, user, prefetched)));
});

function issueMfaChallenge(user) {
  const mfaToken = jwt.sign(
    { purpose: "mfa", userId: user.id },
    process.env.JWT_SECRET,
    { algorithm: "HS256", expiresIn: "5m" }
  );
  return {
    mfaRequired: true,
    mfaToken,
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
  };
}

async function completeLoginAfterMfa(req, res, user) {
  if (user.role === "PLATFORM_ADMIN") {
    return res.json(await runWithoutTenant(() => establishSession(req, res, user)));
  }
  return res.json(await runWithTenant(user.tenantId, () => establishSession(req, res, user)));
}

authRouter.post("/mfa/verify", async (req, res) => {
  const { mfaToken, code, recoveryCode } = req.body || {};
  if (!mfaToken) return res.status(400).json({ error: "mfaToken is required" });
  let payload;
  try {
    payload = jwt.verify(mfaToken, process.env.JWT_SECRET, { algorithms: ["HS256"] });
  } catch {
    return res.status(401).json({ error: "MFA challenge expired" });
  }
  if (payload?.purpose !== "mfa" || !payload.userId) {
    return res.status(401).json({ error: "Invalid MFA challenge" });
  }

  const user = await runWithoutTenant(() => prisma.user.findUnique({ where: { id: payload.userId } }));
  if (!user?.mfaEnabled || !user.mfaSecret) {
    return res.status(400).json({ error: "MFA is not enabled for this account" });
  }

  if (!(await mfaAttempts.take(user.id))) {
    return res.status(429).json({
      error: "Too many wrong codes. Wait 15 minutes, then sign in again.",
      code: "RATE_LIMITED",
    });
  }

  let ok = false;
  const plain = mfaPlainSecret(user);
  if (code && plain && verifyTotp(plain, code)) {
    ok = true;
  } else if (recoveryCode) {
    const next = consumeRecoveryCode(user.mfaRecoveryHashes, recoveryCode);
    if (next) {
      await runWithoutTenant(() =>
        prisma.user.update({ where: { id: user.id }, data: { mfaRecoveryHashes: next } })
      );
      ok = true;
    }
  }
  if (!ok) return res.status(401).json({ error: "Invalid authentication code" });

  await mfaAttempts.clear(user.id);
  return completeLoginAfterMfa(req, res, user);
});

authRouter.post("/mfa/setup", authAllowPlatformMfaSetup, async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.userId } });
  if (!user) return res.status(404).json({ error: "Not found" });
  if (user.mfaEnabled) {
    return res.status(400).json({ error: "MFA is already enabled" });
  }
  const secret = generateTotpSecret();
  await prisma.user.update({
    where: { id: user.id },
    data: { mfaSecret: encryptSecret(secret), mfaEnabled: false },
  });
  const accountName = user.email || user.schoolId || user.name;
  res.json({
    secret,
    otpauthUrl: totpAuthUrl({ secret, accountName }),
  });
});

authRouter.post("/mfa/enable", authAllowPlatformMfaSetup, async (req, res) => {
  const { code } = req.body || {};
  const user = await prisma.user.findUnique({ where: { id: req.user.userId } });
  const plain = mfaPlainSecret(user);
  if (!plain) {
    return res.status(400).json({ error: "Call MFA setup first" });
  }
  if (!verifyTotp(plain, code)) {
    return res.status(400).json({ error: "Invalid authentication code" });
  }
  const recoveryCodes = generateRecoveryCodes();
  invalidateLiveStaffUserCache(user.id);
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: {
      mfaEnabled: true,
      mfaRecoveryHashes: recoveryCodes.map(hashRecoveryCode),
    },
  });
  try {
    await logActivity({
      actorId: user.id,
      action: "MFA_ENABLED",
      summary: `${user.name} enabled MFA`,
      tenantId: user.tenantId || undefined,
    });
  } catch {
    // platform admin may lack tenant
  }
  res.json({
    ok: true,
    user: publicUser(updated),
    recoveryCodes,
  });
});

authRouter.post("/mfa/disable", auth, async (req, res) => {
  const { password, code } = req.body || {};
  const user = await prisma.user.findUnique({ where: { id: req.user.userId } });
  if (!user) return res.status(404).json({ error: "Not found" });
  if (user.role === "PLATFORM_ADMIN" && platformAdminMfaRequired()) {
    return res.status(403).json({
      error: "Platform admin MFA stays on in production.",
      code: "MFA_REQUIRED",
    });
  }
  if (!password || !(await verifyPassword(password, user.passwordHash))) {
    return res.status(401).json({ error: "Password is incorrect" });
  }
  const disablePlain = mfaPlainSecret(user);
  if (user.mfaEnabled && disablePlain && !verifyTotp(disablePlain, code)) {
    return res.status(401).json({ error: "Invalid authentication code" });
  }
  invalidateLiveStaffUserCache(user.id);
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { mfaEnabled: false, mfaSecret: null, mfaRecoveryHashes: null },
  });
  try {
    await logActivity({
      actorId: user.id,
      action: "MFA_DISABLED",
      summary: `${user.name} disabled MFA`,
      tenantId: user.tenantId || undefined,
    });
  } catch {
    // ignore
  }
  res.json({ ok: true, user: publicUser(updated) });
});

function requireRefreshCookie(req, res, next) {
  if (req.cookies?.[REFRESH_COOKIE]) return next();
  return res.status(401).json({ error: "Session expired" });
}

authRouter.post("/refresh", requireRefreshCookie, refreshLimit, async (req, res) => {
  const rotated = await runWithoutTenant(() =>
    rotateRefreshSession(req.cookies?.[REFRESH_COOKIE], {
      userAgent: req.get("user-agent"),
    })
  );
  if (!rotated) {
    clearAuthCookies(res);
    return res.status(401).json({ error: "Session expired" });
  }
  if (rotated.raced) {
    return res.status(409).json({ error: "Session was just renewed in another tab", code: "REFRESH_RACED" });
  }
  const user = await runWithoutTenant(() => prisma.user.findUnique({ where: { id: rotated.userId } }));
  if (!user || user.status !== "ACTIVE") {
    clearAuthCookies(res);
    return res.status(401).json({ error: "Session expired" });
  }
  if (user.role === "PLATFORM_ADMIN") {
    setAccessCookie(res, signToken(user));
    setRefreshCookie(res, rotated.raw);
    return res.json({ user: publicUser(user, null) });
  }
  const school = await runWithoutTenant(() =>
    prisma.school.findUnique({ where: { id: user.tenantId }, select: SCHOOL_AUTH_SELECT })
  );
  if (!school || school.status === "SUSPENDED") {
    clearAuthCookies(res);
    return res.status(403).json({ error: "This school is suspended" });
  }
  setAccessCookie(res, signToken(user));
  setRefreshCookie(res, rotated.raw);
  return res.json({ user: publicUser(user, school) });
});

authRouter.post("/logout", async (req, res) => {
  await runWithoutTenant(() => revokeRefreshSession(req.cookies?.[REFRESH_COOKIE]));
  clearAuthCookies(res);
  return res.json({ ok: true });
});

authRouter.get("/me", authAllowPasswordChange, async (req, res) => {
  const session = await loadUserSession(req.user.userId);
  if (!session) return res.status(404).json({ error: "Not found" });
  res.json(session);
});

/** Signed-out visitors get 200 so a public page load does not log 401. */
authRouter.get("/session", async (req, res) => {
  const canRefresh = Boolean(req.cookies?.[REFRESH_COOKIE]);
  const live = await resolveOptionalStaffUser(req);
  if (!live) return res.json({ user: null, canRefresh });
  const load = () => loadUserSession(live.userId);
  const session =
    live.role === "PLATFORM_ADMIN" || !live.tenantId
      ? await runWithoutTenant(load)
      : await runWithTenant(live.tenantId, load);
  if (!session?.user) return res.json({ user: null, canRefresh });
  res.json({ ...session, canRefresh });
});

authRouter.post("/change-password", authAllowPasswordChange, passwordChangeLimit, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: "Current and new passwords are required" });
  }
  {
    const policyError = validatePasswordPolicy(newPassword);
    if (policyError) {
      return res.status(400).json({ error: policyError.replace(/^Password/, "New password") });
    }
  }
  if (String(newPassword) === String(currentPassword)) {
    return res.status(400).json({ error: "New password must be different from the current password" });
  }

  const user = await prisma.user.findUnique({ where: { id: req.user.userId } });
  if (!user) return res.status(404).json({ error: "Not found" });
  if (!(await verifyPassword(currentPassword, user.passwordHash))) {
    return res.status(401).json({ error: "Current password is incorrect" });
  }

  const updated = await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash: await hashPassword(newPassword),
      mustChangePassword: false,
    },
  });
  await runWithoutTenant(() => revokeAllRefreshSessions(user.id));
  res.json({
    ok: true,
    message: "Password updated",
    ...(await establishSession(req, res, updated)),
  });
});
