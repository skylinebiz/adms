import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../db/client";
import { config } from "../config";
import { signAdminToken } from "./jwt";
import { requireAdminAuth } from "../middleware/requireAdminAuth";
import { slugSchema } from "../utils/slug";
import { getOrCreatePlatformSettings } from "../utils/retention";
import { clientIp, createRateLimiter, rateLimitByIp, sendRateLimited } from "../middleware/rateLimit";
import { appLogger as logger } from "../logger";
import { isMailConfigured, sendMail, smtpConfigFromSettings } from "../utils/mailer";
import { decryptSecret } from "../utils/secretBox";
import { verifyTurnstileToken } from "../utils/turnstile";
import { isDisposableEmail } from "../utils/disposableEmail";
import {
  RESEND_COOLDOWN_MS,
  buildPasswordResetEmail,
  buildVerificationEmail,
  hashVerificationToken,
  isEmailVerified,
  newPasswordResetToken,
  newVerificationToken,
} from "../utils/emailVerification";

export const authRouter = Router();

const COOKIE_MAX_AGE_MS = 12 * 60 * 60 * 1000; // matches JWT TTL

function setSessionCookie(res: import("express").Response, token: string) {
  res.cookie(config.adminSessionCookieName, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: COOKIE_MAX_AGE_MS,
    path: "/",
  });
}

function toPublicUser(user: {
  id: string;
  email: string;
  role: string;
  companyId: string | null;
  mustChangePassword: boolean;
}) {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    companyId: user.companyId,
    mustChangePassword: user.mustChangePassword,
  };
}

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});

// Only FAILED logins count, so a legitimate user is never locked out by
// normal use; a success clears that email's counter. Per-IP stops one source
// spraying many accounts, per-email stops many sources hammering one account.
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const loginIpLimiter = createRateLimiter({ windowMs: LOGIN_WINDOW_MS, max: 30 });
const loginEmailLimiter = createRateLimiter({ windowMs: LOGIN_WINDOW_MS, max: 10 });

authRouter.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request", details: parsed.error.flatten() });
    return;
  }

  const { email, password } = parsed.data;
  const ip = clientIp(req);
  const emailKey = email.toLowerCase();
  const ipCheck = loginIpLimiter.check(ip);
  const emailCheck = loginEmailLimiter.check(emailKey);
  if (!ipCheck.allowed || !emailCheck.allowed) {
    sendRateLimited(
      res,
      Math.max(ipCheck.retryAfterSec, emailCheck.retryAfterSec),
      "Too many failed login attempts. Try again later."
    );
    return;
  }

  const user = await prisma.adminUser.findUnique({ where: { email } });
  // bcrypt.compare is skipped for unknown emails (as before); both branches
  // still count as a failure here.
  const valid = user ? await bcrypt.compare(password, user.passwordHash) : false;
  if (!user || !valid) {
    loginIpLimiter.hit(ip);
    loginEmailLimiter.hit(emailKey);
    res.status(401).json({ error: "Invalid email or password" });
    return;
  }
  loginEmailLimiter.reset(emailKey);

  // Only revealed after the right password, so it says nothing about
  // whether an email is registered.
  if (!isEmailVerified(user)) {
    res.status(403).json({
      error: "Verify your email address first. Check your inbox for the link, or send a new one.",
      code: "EMAIL_NOT_VERIFIED",
    });
    return;
  }

  const token = signAdminToken({
    sub: user.id,
    email: user.email,
    role: user.role as "SUPER_ADMIN" | "COMPANY_ADMIN",
    companyId: user.companyId,
  });
  setSessionCookie(res, token);
  res.json({ user: toPublicUser(user) });
});

// Public self-signup: creates a brand new Company plus its first
// AdminUser (COMPANY_ADMIN), unverified, and emails a verification link.
// No session is issued until the link is clicked (POST /verify-email).
// Guards, in order: signups on and mail configured, honeypot, Turnstile
// (when configured), input validation, disposable-domain check.
const signupSchema = z.object({
  companyName: z.string().trim().min(1).max(200),
  slug: slugSchema,
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

type Settings = Awaited<ReturnType<typeof getOrCreatePlatformSettings>>;

// Signups need a verification email, so they're only open while mail works.
function signupsOpen(s: Settings): boolean {
  return s.signupsEnabled && isMailConfigured(s);
}

function turnstileSecret(s: Settings): string | null {
  return s.turnstileSiteKey ? decryptSecret(s.turnstileSecretKeyEnc) : null;
}

// Public - lets the login/signup screens hide or replace the signup form
// when signups are off, and tells the signup form which Turnstile site key
// to render (null when no CAPTCHA is configured).
authRouter.get("/signup-status", async (_req, res) => {
  const settings = await getOrCreatePlatformSettings(prisma);
  res.json({
    signupsEnabled: signupsOpen(settings),
    turnstileSiteKey: turnstileSecret(settings) ? settings.turnstileSiteKey : null,
    // The login page shows "Forgot password?" only when reset emails can be sent.
    passwordResetEnabled: isMailConfigured(settings),
  });
});

// Every attempt counts (not just successes), so a script probing slugs/emails
// is throttled as hard as one creating accounts.
const signupRateLimit = rateLimitByIp({
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: "Too many signup attempts from this address. Try again later.",
});

async function sendVerification(settings: Settings, to: string, token: string, companyName: string): Promise<void> {
  const smtp = smtpConfigFromSettings(settings);
  if (!smtp || !settings.publicBaseUrl) throw new Error("Mail is not configured");
  await sendMail(smtp, buildVerificationEmail({ to, token, companyName, publicBaseUrl: settings.publicBaseUrl }));
}

authRouter.post("/signup", signupRateLimit, async (req, res) => {
  // Checked server-side, ahead of validation - hiding the form in the UI
  // is only a convenience, not the enforcement.
  const settings = await getOrCreatePlatformSettings(prisma);
  if (!signupsOpen(settings)) {
    res.status(403).json({ error: "Public signups are currently disabled" });
    return;
  }

  // Honeypot: a field hidden from people that bots fill in. They get the
  // normal success response so they don't learn to skip it, and nothing
  // is created.
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (typeof body.website === "string" && body.website.trim() !== "") {
    logger.info({ ip: clientIp(req) }, "signup honeypot triggered; ignored");
    res.status(201).json({ verificationRequired: true, email: typeof body.email === "string" ? body.email : "" });
    return;
  }

  const secret = turnstileSecret(settings);
  if (secret) {
    const token = typeof body.turnstileToken === "string" ? body.turnstileToken : "";
    if (!token || !(await verifyTurnstileToken(secret, token, clientIp(req)))) {
      res.status(400).json({ error: "The security check failed. Please try again.", code: "CAPTCHA_FAILED" });
      return;
    }
  }

  const parsed = signupSchema.safeParse(body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request", details: parsed.error.flatten() });
    return;
  }
  const { companyName, slug, email, password } = parsed.data;

  if (isDisposableEmail(email)) {
    res.status(400).json({ error: "Disposable email addresses aren't accepted. Use your work email address." });
    return;
  }

  // Pre-checks for clean, field-specific 409s. Not required for
  // correctness (the P2002 catch below is the real guarantee) - just
  // avoids depending on Prisma's err.meta.target shape to tell slug and
  // email conflicts apart.
  const [slugTaken, emailTaken] = await Promise.all([
    prisma.company.findUnique({ where: { slug }, select: { id: true } }),
    prisma.adminUser.findUnique({ where: { email }, select: { id: true } }),
  ]);
  if (slugTaken) {
    res.status(409).json({ error: "That company URL is already taken" });
    return;
  }
  if (emailTaken) {
    res.status(409).json({ error: "An account with this email already exists" });
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const verification = newVerificationToken();

  const company = await prisma
    .$transaction(async (tx) => {
      const company = await tx.company.create({ data: { name: companyName, slug } });
      await tx.adminUser.create({
        data: { email, passwordHash, role: "COMPANY_ADMIN", companyId: company.id, ...verification.data },
      });
      return company;
    })
    .catch((err) => {
      // Race-condition safety net only (two concurrent signups for the
      // same slug/email landing between the pre-checks above and this
      // transaction committing).
      if (err?.code === "P2002") return "conflict" as const;
      throw err;
    });

  if (company === "conflict") {
    res.status(409).json({ error: "That company URL or email is already taken" });
    return;
  }

  try {
    await sendVerification(settings, email, verification.token, companyName);
  } catch (err) {
    // Without the email the account could never be verified; undo it so
    // the slug and email are free to try again.
    logger.error({ err, email }, "failed to send signup verification email");
    await prisma.company.delete({ where: { id: company.id } }).catch(() => null);
    res.status(502).json({ error: "We couldn't send the verification email. Please try again later." });
    return;
  }

  res.status(201).json({ verificationRequired: true, email });
});

// Clicking the emailed link lands on the admin UI's /verify-email page,
// which posts the token here. Single use; signs the user straight in.
const verifyRateLimit = rateLimitByIp({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: "Too many verification attempts. Try again later.",
});

authRouter.post("/verify-email", verifyRateLimit, async (req, res) => {
  const parsed = z.object({ token: z.string().min(1).max(200) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request", details: parsed.error.flatten() });
    return;
  }
  const user = await prisma.adminUser.findUnique({
    where: { emailVerificationTokenHash: hashVerificationToken(parsed.data.token) },
  });
  if (!user || !user.emailVerificationExpiresAt || user.emailVerificationExpiresAt < new Date()) {
    res.status(400).json({
      error: "This verification link is invalid or has expired. Sign in to get a new one.",
      code: "INVALID_TOKEN",
    });
    return;
  }
  const verified = await prisma.adminUser.update({
    where: { id: user.id },
    data: { emailVerifiedAt: new Date(), emailVerificationTokenHash: null, emailVerificationExpiresAt: null },
  });
  const token = signAdminToken({
    sub: verified.id,
    email: verified.email,
    role: verified.role as "SUPER_ADMIN" | "COMPANY_ADMIN",
    companyId: verified.companyId,
  });
  setSessionCookie(res, token);
  res.json({ user: toPublicUser(verified) });
});

// Sends a fresh link. Needs the account's password, so it can't be used
// to send mail to an arbitrary address; failures count against the same
// limits as login so it can't be used to guess passwords either.
authRouter.post("/resend-verification", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request", details: parsed.error.flatten() });
    return;
  }
  const { email, password } = parsed.data;
  const ip = clientIp(req);
  const ipCheck = loginIpLimiter.check(ip);
  const emailCheck = loginEmailLimiter.check(email);
  if (!ipCheck.allowed || !emailCheck.allowed) {
    sendRateLimited(res, Math.max(ipCheck.retryAfterSec, emailCheck.retryAfterSec), "Too many failed attempts. Try again later.");
    return;
  }

  const user = await prisma.adminUser.findUnique({ where: { email }, include: { company: true } });
  const valid = user ? await bcrypt.compare(password, user.passwordHash) : false;
  if (!user || !valid) {
    loginIpLimiter.hit(ip);
    loginEmailLimiter.hit(email);
    res.status(401).json({ error: "Invalid email or password" });
    return;
  }
  if (isEmailVerified(user)) {
    res.status(400).json({ error: "This email is already verified. Sign in instead." });
    return;
  }
  const sentAt = user.emailVerificationSentAt?.getTime() ?? 0;
  const waitMs = sentAt + RESEND_COOLDOWN_MS - Date.now();
  if (waitMs > 0) {
    sendRateLimited(res, Math.ceil(waitMs / 1000), "A verification email was just sent. Wait a minute before asking for another.");
    return;
  }

  const settings = await getOrCreatePlatformSettings(prisma);
  if (!isMailConfigured(settings)) {
    res.status(503).json({ error: "Email is not configured on this server. Contact the platform administrator." });
    return;
  }
  const verification = newVerificationToken();
  await prisma.adminUser.update({ where: { id: user.id }, data: verification.data });
  try {
    await sendVerification(settings, email, verification.token, user.company?.name ?? "your company");
  } catch (err) {
    logger.error({ err, email }, "failed to resend verification email");
    res.status(502).json({ error: "We couldn't send the verification email. Please try again later." });
    return;
  }
  res.json({ ok: true });
});

// ---- Forgot password ----
// Always answers the same way whether or not the email has an account, so
// it can't be used to find out who is registered. Needs working mail; the
// login page hides its link otherwise (see signup-status).
const forgotRateLimit = rateLimitByIp({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: "Too many password reset requests from this address. Try again later.",
});

const FORGOT_PASSWORD_RESPONSE = {
  ok: true,
  message: "If an account exists for that email, we've sent a link to reset its password.",
};

authRouter.post("/forgot-password", forgotRateLimit, async (req, res) => {
  const parsed = z.object({ email: z.string().trim().toLowerCase().email() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request", details: parsed.error.flatten() });
    return;
  }
  const settings = await getOrCreatePlatformSettings(prisma);
  const smtp = smtpConfigFromSettings(settings);
  if (!smtp || !settings.publicBaseUrl) {
    res.status(503).json({ error: "Password reset by email isn't available on this server. Contact the platform administrator." });
    return;
  }

  const { email } = parsed.data;
  const user = await prisma.adminUser.findUnique({ where: { email } });
  const lastSent = user?.passwordResetSentAt?.getTime() ?? 0;
  // A repeat inside the cooldown is silently skipped (same response), so
  // the endpoint can't be used to flood someone's inbox.
  if (user && Date.now() - lastSent >= RESEND_COOLDOWN_MS) {
    const reset = newPasswordResetToken();
    await prisma.adminUser.update({ where: { id: user.id }, data: reset.data });
    try {
      await sendMail(smtp, buildPasswordResetEmail({ to: email, token: reset.token, publicBaseUrl: settings.publicBaseUrl }));
    } catch (err) {
      // Logged, not reported: an error here would reveal the account exists.
      logger.error({ err, email }, "failed to send password reset email");
    }
  }
  res.json(FORGOT_PASSWORD_RESPONSE);
});

const resetPasswordSchema = z.object({
  token: z.string().min(1).max(200),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

// Sets the new password from the emailed link and signs the user in. The
// link proves the user owns the inbox, so it also verifies the email.
authRouter.post("/reset-password", verifyRateLimit, async (req, res) => {
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request", details: parsed.error.flatten() });
    return;
  }
  const user = await prisma.adminUser.findUnique({
    where: { passwordResetTokenHash: hashVerificationToken(parsed.data.token) },
  });
  if (!user || !user.passwordResetExpiresAt || user.passwordResetExpiresAt < new Date()) {
    res.status(400).json({
      error: "This password reset link is invalid or has expired. Request a new one.",
      code: "INVALID_TOKEN",
    });
    return;
  }
  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  const updated = await prisma.adminUser.update({
    where: { id: user.id },
    data: {
      passwordHash,
      mustChangePassword: false,
      passwordResetTokenHash: null,
      passwordResetExpiresAt: null,
      emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
      emailVerificationTokenHash: null,
      emailVerificationExpiresAt: null,
    },
  });
  loginEmailLimiter.reset(updated.email);
  const token = signAdminToken({
    sub: updated.id,
    email: updated.email,
    role: updated.role as "SUPER_ADMIN" | "COMPANY_ADMIN",
    companyId: updated.companyId,
  });
  setSessionCookie(res, token);
  res.json({ user: toPublicUser(updated) });
});

authRouter.post("/logout", (_req, res) => {
  res.clearCookie(config.adminSessionCookieName, { path: "/" });
  res.json({ ok: true });
});

authRouter.get("/me", requireAdminAuth, async (req, res) => {
  const user = await prisma.adminUser.findUnique({ where: { id: req.adminUser!.id } });
  if (!user) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  res.json({ user: toPublicUser(user) });
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8, "New password must be at least 8 characters"),
});

authRouter.patch("/me/password", requireAdminAuth, async (req, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request", details: parsed.error.flatten() });
    return;
  }

  const user = await prisma.adminUser.findUnique({ where: { id: req.adminUser!.id } });
  if (!user) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }

  const valid = await bcrypt.compare(parsed.data.currentPassword, user.passwordHash);
  if (!valid) {
    res.status(400).json({ error: "Current password is incorrect" });
    return;
  }

  const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
  await prisma.adminUser.update({
    where: { id: user.id },
    data: { passwordHash, mustChangePassword: false },
  });

  res.json({ ok: true });
});
