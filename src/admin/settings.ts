import { Router } from "express";
import type { PlatformSettings, Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db/client";
import { requireSuperAdmin } from "../middleware/requireAdminAuth";
import { MAX_DATA_RETENTION_DAYS, MIN_DATA_RETENTION_DAYS, getOrCreatePlatformSettings } from "../utils/retention";
import {
  SMTP_SECURITY_MODES,
  SmtpConfig,
  describeSmtpError,
  isMailConfigured,
  sendMail,
  verifySmtp,
} from "../utils/mailer";
import { decryptSecret, encryptSecret } from "../utils/secretBox";
import { checkTurnstileSecret } from "../utils/turnstile";
import { buildTestEmail } from "../utils/emailVerification";

// Platform-wide (not per-company) settings - super_admin only, both to
// read and to change. There is exactly one row, always at this fixed id.
export const settingsRouter = Router();
settingsRouter.use(requireSuperAdmin);

// What the API returns: never the stored secrets, only whether they're set
// (and still decryptable).
export function toPublicSettings(s: PlatformSettings) {
  const { smtpPasswordEnc, turnstileSecretKeyEnc, ...rest } = s;
  return {
    ...rest,
    smtpPasswordSet: decryptSecret(smtpPasswordEnc) !== null,
    turnstileSecretKeySet: decryptSecret(turnstileSecretKeyEnc) !== null,
    mailConfigured: isMailConfigured(s),
  };
}

settingsRouter.get("/", async (_req, res) => {
  const settings = await getOrCreatePlatformSettings(prisma);
  res.json({ settings: toPublicSettings(settings) });
});

// "" and whitespace-only clear an optional text field, same as null.
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v === "" ? null : v));

const publicUrl = z
  .string()
  .trim()
  .max(255)
  .transform((v) => v.replace(/\/+$/, ""))
  .refine((v) => {
    if (v === "") return true;
    try {
      const u = new URL(v);
      return (u.protocol === "https:" || u.protocol === "http:") && u.pathname === "/" && !u.search && !u.hash;
    } catch {
      return false;
    }
  }, "Must be an http(s) origin such as https://adms.example.com, with no path")
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .optional();

const smtpFields = {
  smtpHost: optionalText(255),
  smtpPort: z.number().int().min(1).max(65535).nullable().optional(),
  smtpSecurity: z.enum(SMTP_SECURITY_MODES).nullable().optional(),
  smtpUser: optionalText(320),
  // Omitted keeps the stored password; null clears it.
  smtpPassword: z.string().min(1).max(1024).nullable().optional(),
  smtpFromEmail: z
    .string()
    .trim()
    .email()
    .max(320)
    .nullable()
    .optional()
    .or(z.literal("").transform(() => null)),
  smtpFromName: optionalText(100),
};
const MAIL_KEYS = [...Object.keys(smtpFields), "publicBaseUrl"];
const TURNSTILE_KEYS = ["turnstileSiteKey", "turnstileSecretKey"];

// Every field optional - a genuine partial update. At least one field must
// be present, though - an empty body is almost certainly a client bug.
const updateSchema = z
  .object({
    dataRetentionDays: z.coerce.number().int().min(MIN_DATA_RETENTION_DAYS).max(MAX_DATA_RETENTION_DAYS).optional(),
    // Bounded well above the 5-entry backoff schedule (computeBackoffMs in
    // worker.ts clamps to its last entry for any attempt beyond that, so a
    // higher value just means more 6h-spaced retries, not a crash) - the
    // ceiling exists only to catch a fat-fingered extra zero.
    webhookMaxAttempts: z.coerce.number().int().min(1).max(50).optional(),
    // 1s floor guards against a value so low every attempt would time out
    // before a normal HTTP round-trip could ever complete; 2min ceiling
    // guards against one slow endpoint stalling a whole worker batch.
    webhookTimeoutMs: z.coerce.number().int().min(1000).max(120_000).optional(),
    // Strict boolean, not coerced - z.coerce.boolean() would turn the
    // string "false" into true.
    signupsEnabled: z.boolean().optional(),
    publicBaseUrl: publicUrl,
    ...smtpFields,
    turnstileSiteKey: optionalText(255),
    // Omitted keeps the stored key; null clears it.
    turnstileSecretKey: z.string().trim().min(1).max(255).nullable().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, { message: "No settings provided" });

type Update = z.infer<typeof updateSchema>;

class SettingsError extends Error {}

// The SMTP config the stored row would have after applying `patch`, or
// null when every SMTP field ends up empty. Throws SettingsError for a
// half-filled config.
function mergedSmtp(current: PlatformSettings, patch: Partial<Update>): SmtpConfig | null {
  const pick = <K extends keyof PlatformSettings & keyof Update>(k: K) =>
    (patch[k] !== undefined ? patch[k] : current[k]) as PlatformSettings[K] | null;
  const host = pick("smtpHost");
  const port = pick("smtpPort");
  const security = pick("smtpSecurity");
  const user = pick("smtpUser");
  const fromEmail = pick("smtpFromEmail");
  const fromName = pick("smtpFromName");

  const required = [host, port, security, fromEmail];
  if (required.every((v) => v === null || v === undefined) && !user) return null;
  if (required.some((v) => v === null || v === undefined)) {
    throw new SettingsError("SMTP needs a host, port, security mode and from address (or clear all SMTP fields)");
  }

  let password: string | null = null;
  if (user) {
    if (patch.smtpPassword) {
      password = patch.smtpPassword;
    } else if (patch.smtpPassword === undefined && host === current.smtpHost) {
      // The stored password is only reused for the same host, so it can't
      // be replayed to a different server.
      password = decryptSecret(current.smtpPasswordEnc);
    }
    if (!password) throw new SettingsError("Enter the SMTP password");
  }
  return {
    host: host as string,
    port: port as number,
    security: security as SmtpConfig["security"],
    user: user ?? null,
    password,
    fromEmail: fromEmail as string,
    fromName: fromName ?? null,
  };
}

settingsRouter.patch("/", async (req, res) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request", details: parsed.error.flatten() });
    return;
  }
  const patch = parsed.data;
  const current = await getOrCreatePlatformSettings(prisma);
  const touched = (keys: string[]) => keys.some((k) => k in patch);

  const { smtpPassword, turnstileSecretKey, ...plain } = patch;
  const data: Prisma.PlatformSettingsUpdateInput = { ...plain };

  try {
    // SMTP: any change is checked against the live server before saving,
    // so a config that can't connect or log in is never stored.
    if (touched(Object.keys(smtpFields))) {
      const smtp = mergedSmtp(current, patch);
      if (smtp) {
        try {
          await verifySmtp(smtp);
        } catch (err) {
          throw new SettingsError(`SMTP check failed: ${describeSmtpError(err, smtp)}`);
        }
        data.smtpPasswordEnc = smtp.password ? encryptSecret(smtp.password) : null;
      } else {
        data.smtpPasswordEnc = null;
      }
    }

    // Turnstile: both keys or neither; a new secret is checked with
    // Cloudflare first.
    if (touched(TURNSTILE_KEYS)) {
      const siteKey = patch.turnstileSiteKey !== undefined ? patch.turnstileSiteKey : current.turnstileSiteKey;
      const secretSet =
        turnstileSecretKey !== undefined ? turnstileSecretKey !== null : decryptSecret(current.turnstileSecretKeyEnc) !== null;
      if (!!siteKey !== secretSet) {
        throw new SettingsError("Turnstile needs both the site key and the secret key (or neither)");
      }
      if (turnstileSecretKey) {
        const check = await checkTurnstileSecret(turnstileSecretKey);
        if (check === "invalid") throw new SettingsError("Cloudflare rejected the Turnstile secret key");
        if (check === "unreachable") throw new SettingsError("Could not reach Cloudflare to check the Turnstile secret key");
        data.turnstileSecretKeyEnc = encryptSecret(turnstileSecretKey);
      } else if (turnstileSecretKey === null || !siteKey) {
        data.turnstileSecretKeyEnc = null;
      }
    }

    // Public signups send a verification email, so they can't be turned
    // on without working mail, and mail can't be removed while they're on.
    // Re-sending signupsEnabled: true unchanged (the previous admin UI sends
    // every field on every save) is not blocked, so a deployment with
    // signups on and no SMTP yet can still save unrelated settings.
    const after = { ...current, ...(data as Partial<PlatformSettings>) };
    const turningSignupsOn = patch.signupsEnabled === true && !current.signupsEnabled;
    if (after.signupsEnabled && (turningSignupsOn || touched(MAIL_KEYS)) && !isMailConfigured(after)) {
      throw new SettingsError(
        "Public signups need working SMTP settings and a public URL, because every signup must verify its email. Configure both, or turn signups off."
      );
    }
  } catch (err) {
    if (err instanceof SettingsError) {
      res.status(400).json({ error: err.message });
      return;
    }
    throw err;
  }

  const settings = await prisma.platformSettings.update({ where: { id: "singleton" }, data });
  res.json({ settings: toPublicSettings(settings) });
});

const smtpTestSchema = z.object({
  smtpHost: z.string().trim().min(1).max(255),
  smtpPort: z.number().int().min(1).max(65535),
  smtpSecurity: z.enum(SMTP_SECURITY_MODES),
  smtpUser: optionalText(320),
  smtpPassword: z.string().min(1).max(1024).nullable().optional(),
  smtpFromEmail: z.string().trim().email().max(320),
  smtpFromName: optionalText(100),
  // Defaults to the signed-in super admin.
  to: z.string().trim().toLowerCase().email().optional(),
});

// Sends a real test email with the given (unsaved) SMTP values. Super
// admin only; it connects wherever the super admin points it, which is
// intended (a self-hoster may use a relay on localhost).
settingsRouter.post("/smtp/test", async (req, res) => {
  const parsed = smtpTestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request", details: parsed.error.flatten() });
    return;
  }
  const { to, ...fields } = parsed.data;
  const current = await getOrCreatePlatformSettings(prisma);
  let smtp: SmtpConfig | null;
  try {
    smtp = mergedSmtp(current, fields);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
    return;
  }
  const recipient = to ?? req.adminUser!.email;
  try {
    await sendMail(smtp!, buildTestEmail(recipient));
  } catch (err) {
    res.status(400).json({ error: `SMTP test failed: ${describeSmtpError(err, smtp!)}` });
    return;
  }
  res.json({ ok: true, to: recipient });
});
