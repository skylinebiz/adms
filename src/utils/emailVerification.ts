import crypto from "node:crypto";
import type { MailMessage } from "./mailer";

// How long the emailed link works. After that the user signs in (with the
// right password) to get a fresh one.
export const VERIFICATION_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
// Minimum gap between two verification emails to the same account.
export const RESEND_COOLDOWN_MS = 60 * 1000;
// A public signup still unverified after this long is deleted by the
// worker's retention sweep (company and admin), which also frees its slug
// and email for a real signup.
export const UNVERIFIED_SIGNUP_TTL_HOURS = 48;

// The one definition of "verified" used by login, resend, the admin-users
// list and the unverified-signup cleanup. An account is unverified only when
// a verification email was actually sent to it and never clicked. Accounts
// that never went through the new signup flow count as verified - including
// any written by the previous server version during a rolling deploy, after
// the migration ran but before the new server took over. They must never be
// locked out or cleaned up.
export function isEmailVerified(user: {
  emailVerifiedAt: Date | null;
  emailVerificationSentAt: Date | null;
}): boolean {
  return user.emailVerifiedAt !== null || user.emailVerificationSentAt === null;
}

export function hashVerificationToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

// The raw token goes in the email; only its hash is stored.
export function newVerificationToken(now = new Date()) {
  const token = crypto.randomBytes(32).toString("base64url");
  return {
    token,
    data: {
      emailVerificationTokenHash: hashVerificationToken(token),
      emailVerificationExpiresAt: new Date(now.getTime() + VERIFICATION_TOKEN_TTL_MS),
      emailVerificationSentAt: now,
    },
  };
}

const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

export function buildVerificationEmail(opts: {
  to: string;
  publicBaseUrl: string;
  token: string;
  companyName: string;
}): MailMessage {
  const link = `${opts.publicBaseUrl.replace(/\/+$/, "")}/admin/verify-email?token=${encodeURIComponent(opts.token)}`;
  const hours = VERIFICATION_TOKEN_TTL_MS / 3_600_000;
  const footer = `This link works for ${hours} hours. If you didn't sign up, ignore this email and the account will be removed automatically.`;
  const text = [`Confirm your email to finish setting up "${opts.companyName}" on ADMS.`, "", link, "", footer].join("\n");
  const html = `<p>Confirm your email to finish setting up <strong>${escapeHtml(opts.companyName)}</strong> on ADMS.</p>
<p><a href="${escapeHtml(link)}">Verify my email</a></p>
<p style="color:#666;font-size:13px">Or paste this link into your browser:<br>${escapeHtml(link)}</p>
<p style="color:#666;font-size:13px">${escapeHtml(footer)}</p>`;
  return { to: opts.to, subject: "Verify your email for ADMS", text, html };
}

export function buildTestEmail(to: string): MailMessage {
  return {
    to,
    subject: "ADMS SMTP test",
    text: "This is a test email from your ADMS server. Your SMTP settings work.",
  };
}

// ---- Forgot password ----

// Short-lived on purpose: a reset link is a password-equivalent.
export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

export function newPasswordResetToken(now = new Date()) {
  const token = crypto.randomBytes(32).toString("base64url");
  return {
    token,
    data: {
      passwordResetTokenHash: hashVerificationToken(token),
      passwordResetExpiresAt: new Date(now.getTime() + PASSWORD_RESET_TTL_MS),
      passwordResetSentAt: now,
    },
  };
}

export function buildPasswordResetEmail(opts: { to: string; publicBaseUrl: string; token: string }): MailMessage {
  const link = `${opts.publicBaseUrl.replace(/\/+$/, "")}/admin/reset-password?token=${encodeURIComponent(opts.token)}`;
  const minutes = PASSWORD_RESET_TTL_MS / 60_000;
  const footer = `This link works for ${minutes} minutes and can be used once. If you did not ask to reset your password, ignore this email; your password stays the same.`;
  const text = ["Someone asked to reset the password for your ADMS account.", "", link, "", footer].join("\n");
  const html = `<p>Someone asked to reset the password for your ADMS account.</p>
<p><a href="${escapeHtml(link)}">Choose a new password</a></p>
<p style="color:#666;font-size:13px">Or paste this link into your browser:<br>${escapeHtml(link)}</p>
<p style="color:#666;font-size:13px">${escapeHtml(footer)}</p>`;
  return { to: opts.to, subject: "Reset your ADMS password", text, html };
}
