import nodemailer from "nodemailer";
import type { PlatformSettings } from "@prisma/client";
import { decryptSecret } from "./secretBox";

export const SMTP_SECURITY_MODES = ["ssl", "starttls", "none"] as const;
export type SmtpSecurity = (typeof SMTP_SECURITY_MODES)[number];

export interface SmtpConfig {
  host: string;
  port: number;
  security: SmtpSecurity;
  user: string | null;
  password: string | null;
  fromEmail: string;
  fromName: string | null;
}

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

// The subset of a nodemailer transport this app uses. Tests swap the
// factory (setMailTransportFactory) so nothing talks to a real server.
export interface MailTransport {
  verify(): Promise<unknown>;
  sendMail(message: Record<string, unknown>): Promise<unknown>;
  close?(): void;
}
type TransportFactory = (cfg: SmtpConfig) => MailTransport;

// Bounded so a wrong host/port fails the Settings check in seconds instead
// of hanging the request.
const TIMEOUT_MS = 15_000;

const defaultFactory: TransportFactory = (cfg) =>
  nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.security === "ssl",
    requireTLS: cfg.security === "starttls",
    ignoreTLS: cfg.security === "none",
    auth: cfg.user ? { user: cfg.user, pass: cfg.password ?? "" } : undefined,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  }) as unknown as MailTransport;

let transportFactory: TransportFactory = defaultFactory;

export function setMailTransportFactory(factory: TransportFactory | null): void {
  transportFactory = factory ?? defaultFactory;
}

// The stored config, or null when mail isn't fully configured - including
// when a stored password can no longer be decrypted.
export function smtpConfigFromSettings(s: PlatformSettings): SmtpConfig | null {
  if (!s.smtpHost || !s.smtpPort || !s.smtpSecurity || !s.smtpFromEmail) return null;
  if (!(SMTP_SECURITY_MODES as readonly string[]).includes(s.smtpSecurity)) return null;
  const password = decryptSecret(s.smtpPasswordEnc);
  if (s.smtpUser && !password) return null;
  return {
    host: s.smtpHost,
    port: s.smtpPort,
    security: s.smtpSecurity as SmtpSecurity,
    user: s.smtpUser,
    password: s.smtpUser ? password : null,
    fromEmail: s.smtpFromEmail,
    fromName: s.smtpFromName,
  };
}

// Signup verification needs both a working SMTP config and a public URL to
// put in the links.
export function isMailConfigured(s: PlatformSettings): boolean {
  return smtpConfigFromSettings(s) !== null && !!s.publicBaseUrl;
}

// SMTP errors can echo parts of the AUTH exchange; keep what's shown to the
// admin short and without the password.
export function describeSmtpError(err: unknown, cfg: SmtpConfig): string {
  const e = err as { message?: string; code?: string };
  let msg = (e?.message ?? String(err)).replace(/\s+/g, " ").trim();
  if (cfg.password) msg = msg.split(cfg.password).join("***");
  if (msg.length > 300) msg = `${msg.slice(0, 300)}...`;
  return e?.code && !msg.includes(e.code) ? `${msg} (${e.code})` : msg;
}

// Connects and authenticates without sending anything.
export async function verifySmtp(cfg: SmtpConfig): Promise<void> {
  const transport = transportFactory(cfg);
  try {
    await transport.verify();
  } finally {
    transport.close?.();
  }
}

export async function sendMail(cfg: SmtpConfig, message: MailMessage): Promise<void> {
  const transport = transportFactory(cfg);
  try {
    await transport.sendMail({
      from: cfg.fromName ? { name: cfg.fromName, address: cfg.fromEmail } : cfg.fromEmail,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
  } finally {
    transport.close?.();
  }
}
