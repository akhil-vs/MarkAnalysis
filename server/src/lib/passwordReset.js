/**
 * Self-service password reset. The raw token is emailed once and only its hash is stored.
 * The request always returns the same message so an address cannot be probed.
 */
import { hashRefreshToken, newRefreshToken } from "./authCookies.js";
import { flushEmailOutbox, queueEmail } from "./mailer.js";
import { hashPassword, validatePasswordPolicy } from "./password.js";
import { prisma } from "./prisma.js";
import { runWithoutTenant } from "./tenant.js";
import { invalidateLiveStaffUserCache } from "../middleware/auth.js";
import { revokeAllRefreshSessions } from "./authCookies.js";

export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;
export const PASSWORD_RESET_REQUEST_MESSAGE =
  "If that email has an account, a reset link is on its way.";

export function appOrigin(env = process.env) {
  const raw = env.CLIENT_ORIGIN || env.PUBLIC_APP_URL || "http://127.0.0.1:5173";
  return String(raw)
    .split(",")[0]
    .trim()
    .replace(/\/$/, "");
}

export function resetLink(token, env = process.env) {
  return `${appOrigin(env)}/reset-password?token=${encodeURIComponent(token)}`;
}

/** Queue a reset email for an active account and send that message before returning. */
export async function requestPasswordReset(email, { now = Date.now() } = {}) {
  const address = String(email || "")
    .trim()
    .toLowerCase();
  if (!address) return { queued: false };

  return runWithoutTenant(async () => {
    const user = await prisma.user.findUnique({
      where: { email: address },
      select: { id: true, email: true, name: true, status: true, tenantId: true },
    });
    if (!user || user.status !== "ACTIVE" || !user.email) return { queued: false };

    const token = newRefreshToken();
    const expiresAt = new Date(now + PASSWORD_RESET_TTL_MS).toISOString();
    await prisma.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date(now).toISOString() },
    });
    await prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash: hashRefreshToken(token),
        expiresAt,
      },
    });

    const link = resetLink(token);
    const row = await queueEmail({
      tenantId: user.tenantId,
      toEmail: user.email,
      subject: "Reset your TermLens password",
      bodyText: [
        `Hello ${user.name || "there"},`,
        "",
        "Use this link to choose a new password. It expires in one hour and can be used once.",
        link,
        "",
        "If you did not ask for this, you can ignore this email.",
      ].join("\n"),
      kind: "password_reset",
      meta: { userId: user.id },
    });

    try {
      await flushEmailOutbox({ limit: 1, ids: [row.id] });
    } catch {
      // The row stays pending for the next mail flush.
    }
    return { queued: true, outboxId: row.id };
  });
}

export async function completePasswordReset({ token, password, now = Date.now() } = {}) {
  const raw = String(token || "").trim();
  if (!raw) {
    const err = new Error("This reset link is invalid or has expired");
    err.status = 400;
    throw err;
  }
  const policyError = validatePasswordPolicy(password);
  if (policyError) {
    const err = new Error(policyError);
    err.status = 400;
    throw err;
  }

  return runWithoutTenant(async () => {
    const row = await prisma.passwordResetToken.findUnique({
      where: { tokenHash: hashRefreshToken(raw) },
    });
    const expires = row?.expiresAt ? Date.parse(row.expiresAt) : NaN;
    if (!row || row.usedAt || Number.isNaN(expires) || expires <= now) {
      const err = new Error("This reset link is invalid or has expired");
      err.status = 400;
      throw err;
    }

    const user = await prisma.user.findUnique({ where: { id: row.userId } });
    if (!user || user.status !== "ACTIVE") {
      const err = new Error("This reset link is invalid or has expired");
      err.status = 400;
      throw err;
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: await hashPassword(String(password)),
        mustChangePassword: false,
      },
    });
    await prisma.passwordResetToken.update({
      where: { id: row.id },
      data: { usedAt: new Date(now).toISOString() },
    });
    await prisma.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date(now).toISOString() },
    });
    invalidateLiveStaffUserCache(user.id);
    await revokeAllRefreshSessions(user.id);
    return { ok: true };
  });
}
