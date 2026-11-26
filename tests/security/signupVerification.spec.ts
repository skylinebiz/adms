import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma } from "../../src/db/client";
import { cleanupAll, createAdmin, createCompany, RUN_TAG, TestAdmin, TestCompany } from "../helpers/securityTestApp";
import { MailTransport, setMailTransportFactory, SmtpConfig } from "../../src/utils/mailer";
import { decryptSecret, encryptSecret } from "../../src/utils/secretBox";
import { runRetentionSweep } from "../../src/retentionSweep";
import { config } from "../../src/config";
import { buildApp } from "../../src/app";

// Signup/login/resend are rate limited per client IP. Each request here gets
// its own IP (via X-Forwarded-For on an app that trusts it) so the limits
// never interfere with what a test is checking.
const app = buildApp();
app.set("trust proxy", true);
let ipSeq = 0;
const nextIp = () => { ipSeq += 1; return `10.77.${Math.floor(ipSeq / 250)}.${(ipSeq % 250) + 1}`; };
const httpPost = (path: string) => request(app).post(path).set("X-Forwarded-For", nextIp());
const httpGet = (path: string) => request(app).get(path).set("X-Forwarded-For", nextIp());
const httpPatch = (path: string) => request(app).patch(path).set("X-Forwarded-For", nextIp());

// Public signup with email verification, the disposable-domain block, the
// honeypot, Turnstile, and the mail/signup Settings. This is the only spec
// that changes those PlatformSettings fields (vitest runs files in
// parallel against one DB), and it restores them afterwards. SMTP never
// leaves the process: the mail transport is swapped for a fake.

const MAIL_FIELDS = [
  "signupsEnabled",
  "publicBaseUrl",
  "smtpHost",
  "smtpPort",
  "smtpSecurity",
  "smtpUser",
  "smtpPasswordEnc",
  "smtpFromEmail",
  "smtpFromName",
  "turnstileSiteKey",
  "turnstileSecretKeyEnc",
] as const;
let original: Record<string, unknown>;

const sent: { cfg: SmtpConfig; message: Record<string, unknown> }[] = [];
let failVerify = false;
let failSend = false;

const SMTP = {
  smtpHost: "smtp.example.test",
  smtpPort: 465,
  smtpSecurity: "ssl",
  smtpUser: "mailer@example.test",
  smtpFromEmail: "no-reply@example.test",
  smtpFromName: "ADMS Test",
};
const SMTP_PASSWORD = "smtp-secret-pw";

async function configureMail(extra: Record<string, unknown> = {}) {
  await prisma.platformSettings.update({
    where: { id: "singleton" },
    data: {
      signupsEnabled: true,
      publicBaseUrl: "https://adms.example.test",
      ...SMTP,
      smtpPasswordEnc: encryptSecret(SMTP_PASSWORD),
      turnstileSiteKey: null,
      turnstileSecretKeyEnc: null,
      ...extra,
    },
  });
}

let seq = 0;
function signupBody(overrides: Record<string, unknown> = {}) {
  seq += 1;
  const slug = `su-${RUN_TAG}-${seq}`;
  return {
    companyName: `Signup Co ${seq}`,
    slug,
    email: `${slug}@example.com`,
    password: "longenough1",
    ...overrides,
  };
}

function tokenFromLastMail(): string {
  const text = String(sent.at(-1)!.message.text);
  const match = text.match(/verify-email\?token=([A-Za-z0-9_-]+)/);
  expect(match).not.toBeNull();
  return decodeURIComponent(match![1]);
}

let companyA: TestCompany;
let adminA: TestAdmin;
let superAdmin: TestAdmin;

beforeAll(async () => {
  const row = await prisma.platformSettings.upsert({ where: { id: "singleton" }, update: {}, create: { id: "singleton" } });
  original = Object.fromEntries(MAIL_FIELDS.map((k) => [k, row[k]]));
  setMailTransportFactory(
    (cfg): MailTransport => ({
      async verify() {
        if (failVerify) throw Object.assign(new Error(`Invalid login: 535 Authentication failed for ${cfg.password}`), { code: "EAUTH" });
        return true;
      },
      async sendMail(message) {
        if (failSend) throw new Error("connect ECONNREFUSED");
        sent.push({ cfg, message });
        return { messageId: "x" };
      },
    })
  );
  companyA = await createCompany();
  adminA = await createAdmin("COMPANY_ADMIN", companyA.id);
  superAdmin = await createAdmin("SUPER_ADMIN", null);
});

beforeEach(async () => {
  sent.length = 0;
  failVerify = false;
  failSend = false;
  await configureMail();
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await prisma.platformSettings.update({ where: { id: "singleton" }, data: original });
  setMailTransportFactory(null);
  await cleanupAll();
});

describe("signup-status", () => {
  it("is open only while signups are on AND mail is configured", async () => {
    let res = await httpGet("/api/admin/auth/signup-status");
    expect(res.body).toEqual({ signupsEnabled: true, turnstileSiteKey: null, passwordResetEnabled: true });

    await prisma.platformSettings.update({ where: { id: "singleton" }, data: { smtpHost: null } });
    res = await httpGet("/api/admin/auth/signup-status");
    expect(res.body.signupsEnabled).toBe(false);

    await configureMail({ signupsEnabled: false });
    res = await httpGet("/api/admin/auth/signup-status");
    expect(res.body.signupsEnabled).toBe(false);
  });
});

describe("signup -> verify -> login", () => {
  it("creates an unverified account with no session, emails a link, and blocks login until verified", async () => {
    const body = signupBody();
    const res = await httpPost("/api/admin/auth/signup").send(body);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ verificationRequired: true, email: body.email });
    expect(res.headers["set-cookie"]).toBeUndefined();

    const user = await prisma.adminUser.findUniqueOrThrow({ where: { email: body.email } });
    expect(user.emailVerifiedAt).toBeNull();
    expect(user.emailVerificationTokenHash).toBeTruthy();

    expect(sent).toHaveLength(1);
    expect(sent[0].message.to).toBe(body.email);
    expect(String(sent[0].message.text)).toContain("https://adms.example.test/admin/verify-email?token=");
    const token = tokenFromLastMail();
    // Only the hash is stored.
    expect(user.emailVerificationTokenHash).not.toBe(token);

    const blocked = await httpPost("/api/admin/auth/login").send({ email: body.email, password: body.password });
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe("EMAIL_NOT_VERIFIED");
    expect(blocked.headers["set-cookie"]).toBeUndefined();

    // Wrong password never reveals the verification state.
    const wrong = await httpPost("/api/admin/auth/login").send({ email: body.email, password: "wrong-password" });
    expect(wrong.status).toBe(401);
    expect(wrong.body.code).toBeUndefined();

    const verified = await httpPost("/api/admin/auth/verify-email").send({ token });
    expect(verified.status).toBe(200);
    expect(verified.body.user.email).toBe(body.email);
    expect(String(verified.headers["set-cookie"])).toContain(`${config.adminSessionCookieName}=`);

    const reuse = await httpPost("/api/admin/auth/verify-email").send({ token });
    expect(reuse.status).toBe(400);

    const login = await httpPost("/api/admin/auth/login").send({ email: body.email, password: body.password });
    expect(login.status).toBe(200);
  });

  it("ignores attacker-supplied role/companyId/id and always creates a COMPANY_ADMIN of a new company", async () => {
    const body = signupBody({ role: "SUPER_ADMIN", companyId: companyA.id, id: "attacker-chosen-id", emailVerifiedAt: new Date() });
    const res = await httpPost("/api/admin/auth/signup").send(body);
    expect(res.status).toBe(201);
    const user = await prisma.adminUser.findUniqueOrThrow({ where: { email: body.email } });
    expect(user.role).toBe("COMPANY_ADMIN");
    expect(user.companyId).not.toBe(companyA.id);
    expect(user.id).not.toBe("attacker-chosen-id");
    expect(user.emailVerifiedAt).toBeNull();
  });

  it("rejects an expired link", async () => {
    const body = signupBody();
    await httpPost("/api/admin/auth/signup").send(body).expect(201);
    const token = tokenFromLastMail();
    await prisma.adminUser.update({ where: { email: body.email }, data: { emailVerificationExpiresAt: new Date(Date.now() - 1000) } });
    const res = await httpPost("/api/admin/auth/verify-email").send({ token });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("INVALID_TOKEN");
  });

  it("rejects an unknown token", async () => {
    const res = await httpPost("/api/admin/auth/verify-email").send({ token: "not-a-real-token" });
    expect(res.status).toBe(400);
  });
});

describe("resend verification", () => {
  it("needs the right password, enforces a cooldown, and replaces the old link", async () => {
    const body = signupBody();
    await httpPost("/api/admin/auth/signup").send(body).expect(201);
    const firstToken = tokenFromLastMail();

    const wrong = await httpPost("/api/admin/auth/resend-verification").send({ email: body.email, password: "nope-nope" });
    expect(wrong.status).toBe(401);

    const tooSoon = await httpPost("/api/admin/auth/resend-verification").send({ email: body.email, password: body.password });
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.headers["retry-after"]).toBeDefined();

    await prisma.adminUser.update({ where: { email: body.email }, data: { emailVerificationSentAt: new Date(Date.now() - 120_000) } });
    const ok = await httpPost("/api/admin/auth/resend-verification").send({ email: body.email, password: body.password });
    expect(ok.status).toBe(200);
    expect(sent).toHaveLength(2);
    const secondToken = tokenFromLastMail();
    expect(secondToken).not.toBe(firstToken);

    expect((await httpPost("/api/admin/auth/verify-email").send({ token: firstToken })).status).toBe(400);
    expect((await httpPost("/api/admin/auth/verify-email").send({ token: secondToken })).status).toBe(200);

    const already = await httpPost("/api/admin/auth/resend-verification").send({ email: body.email, password: body.password });
    expect(already.status).toBe(400);
  });
});

describe("signup guards", () => {
  it("refuses with 403 and creates nothing while signups are off", async () => {
    await configureMail({ signupsEnabled: false });
    const body = signupBody();
    const res = await httpPost("/api/admin/auth/signup").send(body);
    expect(res.status).toBe(403);
    expect(await prisma.company.findUnique({ where: { slug: body.slug } })).toBeNull();
  });

  it("refuses with 403 when signups are on but SMTP isn't configured", async () => {
    await configureMail({ smtpHost: null });
    const body = signupBody();
    expect((await httpPost("/api/admin/auth/signup").send(body)).status).toBe(403);
  });

  it.each(["mailinator.com", "sub.mailinator.com", "guerrillamail.com", "MAILINATOR.COM"])(
    "rejects a disposable email domain: %s",
    async (domain) => {
      const body = signupBody();
      body.email = `someone-${RUN_TAG}@${domain}`;
      const res = await httpPost("/api/admin/auth/signup").send(body);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/Disposable/);
      expect(await prisma.company.findUnique({ where: { slug: body.slug } })).toBeNull();
      expect(sent).toHaveLength(0);
    }
  );

  it("honeypot: pretends success but creates nothing and sends nothing", async () => {
    const body = signupBody({ website: "http://spam.example" });
    const res = await httpPost("/api/admin/auth/signup").send(body);
    expect(res.status).toBe(201);
    expect(res.body.verificationRequired).toBe(true);
    expect(await prisma.company.findUnique({ where: { slug: body.slug } })).toBeNull();
    expect(sent).toHaveLength(0);
  });

  it("rolls the signup back when the verification email can't be sent", async () => {
    failSend = true;
    const body = signupBody();
    const res = await httpPost("/api/admin/auth/signup").send(body);
    expect(res.status).toBe(502);
    expect(await prisma.company.findUnique({ where: { slug: body.slug } })).toBeNull();
    expect(await prisma.adminUser.findUnique({ where: { email: body.email } })).toBeNull();
  });
});

describe("Turnstile", () => {
  beforeEach(async () => {
    await configureMail({ turnstileSiteKey: "site-key-123", turnstileSecretKeyEnc: encryptSecret("turnstile-secret") });
  });

  function stubSiteverify(success: boolean) {
    return vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ success }), { status: 200 }));
  }

  it("signup-status exposes the site key", async () => {
    const res = await httpGet("/api/admin/auth/signup-status");
    expect(res.body.turnstileSiteKey).toBe("site-key-123");
  });

  it("rejects a missing token without calling Cloudflare", async () => {
    const fetchSpy = stubSiteverify(true);
    const res = await httpPost("/api/admin/auth/signup").send(signupBody());
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("CAPTCHA_FAILED");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects a token Cloudflare says is invalid", async () => {
    stubSiteverify(false);
    const res = await httpPost("/api/admin/auth/signup").send(signupBody({ turnstileToken: "bad" }));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("CAPTCHA_FAILED");
  });

  it("fails closed when Cloudflare is unreachable", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network down"));
    const res = await httpPost("/api/admin/auth/signup").send(signupBody({ turnstileToken: "tok" }));
    expect(res.status).toBe(400);
  });

  it("accepts a valid token and sends the secret to Cloudflare", async () => {
    const fetchSpy = stubSiteverify(true);
    const res = await httpPost("/api/admin/auth/signup").send(signupBody({ turnstileToken: "good" }));
    expect(res.status).toBe(201);
    const sentBody = String((fetchSpy.mock.calls[0][1] as RequestInit).body);
    expect(sentBody).toContain("secret=turnstile-secret");
    expect(sentBody).toContain("response=good");
  });
});

describe("mail settings (super admin)", () => {
  const patch = (body: unknown, cookie = superAdmin.cookie) =>
    httpPatch("/api/admin/settings").set("Cookie", cookie).send(body);

  it("never returns stored secrets", async () => {
    const res = await httpGet("/api/admin/settings").set("Cookie", superAdmin.cookie);
    expect(res.status).toBe(200);
    expect(res.body.settings.smtpPasswordEnc).toBeUndefined();
    expect(res.body.settings.turnstileSecretKeyEnc).toBeUndefined();
    expect(res.body.settings.smtpPasswordSet).toBe(true);
    expect(res.body.settings.mailConfigured).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain(SMTP_PASSWORD);
  });

  it("checks SMTP against the server before saving, and rejects a failing config without the password in the error", async () => {
    failVerify = true;
    const res = await patch({ ...SMTP, smtpHost: "smtp.other.test", smtpPassword: "wrong-pw" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/SMTP check failed/);
    expect(res.body.error).not.toContain("wrong-pw");
    const row = await prisma.platformSettings.findUniqueOrThrow({ where: { id: "singleton" } });
    expect(row.smtpHost).toBe(SMTP.smtpHost);
  });

  it("saves a working config with the password encrypted at rest", async () => {
    const res = await patch({ ...SMTP, smtpHost: "smtp.zoho.test", smtpPassword: "new-pw" });
    expect(res.status).toBe(200);
    expect(res.body.settings.smtpHost).toBe("smtp.zoho.test");
    const row = await prisma.platformSettings.findUniqueOrThrow({ where: { id: "singleton" } });
    expect(row.smtpPasswordEnc).not.toContain("new-pw");
    expect(decryptSecret(row.smtpPasswordEnc)).toBe("new-pw");
  });

  it("keeps the stored password when omitted for the same host, but requires it for a new host", async () => {
    expect((await patch({ ...SMTP, smtpFromName: "Renamed" })).status).toBe(200);
    const newHost = await patch({ ...SMTP, smtpHost: "smtp.elsewhere.test" });
    expect(newHost.status).toBe(400);
    expect(newHost.body.error).toMatch(/password/i);
  });

  it("rejects a half-filled SMTP config", async () => {
    const res = await patch({ smtpHost: "smtp.example.test", smtpFromEmail: null });
    expect(res.status).toBe(400);
  });

  it("can't turn signups on without mail; can clear mail once signups are off", async () => {
    const clearWhileOn = await patch({ smtpHost: null, smtpPort: null, smtpSecurity: null, smtpUser: null, smtpFromEmail: null, smtpFromName: null });
    expect(clearWhileOn.status).toBe(400);

    expect((await patch({ signupsEnabled: false })).status).toBe(200);
    const cleared = await patch({ smtpHost: null, smtpPort: null, smtpSecurity: null, smtpUser: null, smtpFromEmail: null, smtpFromName: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.settings.smtpPasswordSet).toBe(false);
    expect(cleared.body.settings.mailConfigured).toBe(false);

    const turnOn = await patch({ signupsEnabled: true });
    expect(turnOn.status).toBe(400);
    expect(turnOn.body.error).toMatch(/SMTP/);

    // Unrelated settings still save without mail configured.
    expect((await patch({ webhookTimeoutMs: 8000 })).status).toBe(200);
  });

  it("requires a public URL for signups, and validates its shape", async () => {
    expect((await patch({ publicBaseUrl: "ftp://x.test" })).status).toBe(400);
    expect((await patch({ publicBaseUrl: "https://x.test/some/path" })).status).toBe(400);
    expect((await patch({ publicBaseUrl: null })).status).toBe(400); // signups are on
    const ok = await patch({ publicBaseUrl: "https://adms.example.test/" });
    expect(ok.status).toBe(200);
    expect(ok.body.settings.publicBaseUrl).toBe("https://adms.example.test");
  });

  it.each(["false", 0, null])("rejects a non-boolean signupsEnabled: %p", async (value) => {
    expect((await patch({ signupsEnabled: value })).status).toBe(400);
  });

  it("company_admin can't change settings or send test mail", async () => {
    expect((await patch({ signupsEnabled: false }, adminA.cookie)).status).toBe(403);
    const test = await httpPost("/api/admin/settings/smtp/test")
      .set("Cookie", adminA.cookie)
      .send({ ...SMTP, smtpPassword: "x" });
    expect(test.status).toBe(403);
  });

  it("Turnstile keys must come as a pair, and a rejected secret isn't saved", async () => {
    expect((await patch({ turnstileSiteKey: "only-site" })).status).toBe(400);

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ success: false, "error-codes": ["invalid-input-secret"] }), { status: 200 })
    );
    const bad = await patch({ turnstileSiteKey: "site", turnstileSecretKey: "bad-secret" });
    expect(bad.status).toBe(400);

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ success: false, "error-codes": ["invalid-input-response"] }), { status: 200 })
    );
    const good = await patch({ turnstileSiteKey: "site", turnstileSecretKey: "good-secret" });
    expect(good.status).toBe(200);
    expect(good.body.settings.turnstileSecretKeySet).toBe(true);

    const off = await patch({ turnstileSiteKey: null, turnstileSecretKey: null });
    expect(off.status).toBe(200);
    expect(off.body.settings.turnstileSecretKeySet).toBe(false);
  });
});

describe("SMTP test endpoint", () => {
  const test = (body: unknown) => httpPost("/api/admin/settings/smtp/test").set("Cookie", superAdmin.cookie).send(body);

  it("sends a real message to the signed-in super admin by default, using unsaved values", async () => {
    const res = await test({ ...SMTP, smtpHost: "smtp.unsaved.test", smtpPassword: "typed-pw" });
    expect(res.status).toBe(200);
    expect(res.body.to).toBe(superAdmin.email);
    expect(sent).toHaveLength(1);
    expect(sent[0].cfg.host).toBe("smtp.unsaved.test");
    expect(sent[0].cfg.password).toBe("typed-pw");
  });

  it("reuses the stored password only for the stored host", async () => {
    expect((await test({ ...SMTP, to: "someone@example.com" })).status).toBe(200);
    expect(sent[0].cfg.password).toBe(SMTP_PASSWORD);
    const other = await test({ ...SMTP, smtpHost: "attacker.example" });
    expect(other.status).toBe(400);
    expect(sent).toHaveLength(1);
  });

  it("reports a send failure as 400", async () => {
    failSend = true;
    const res = await test({ ...SMTP, smtpPassword: "x" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/SMTP test failed/);
  });
});

describe("unverified signup cleanup", () => {
  it("deletes stale unverified signups only", async () => {
    const stale = signupBody();
    const fresh = signupBody();
    await httpPost("/api/admin/auth/signup").send(stale).expect(201);
    await httpPost("/api/admin/auth/signup").send(fresh).expect(201);
    const old = new Date(Date.now() - 49 * 60 * 60 * 1000);
    await prisma.company.update({ where: { slug: stale.slug }, data: { createdAt: old } });

    // An old company with a verified admin is never touched.
    const verifiedCo = await createCompany();
    await createAdmin("COMPANY_ADMIN", verifiedCo.id);
    await prisma.company.update({ where: { id: verifiedCo.id }, data: { createdAt: old } });

    const result = await runRetentionSweep();
    expect(result.deletedUnverifiedCompanies).toBeGreaterThanOrEqual(1);
    expect(await prisma.company.findUnique({ where: { slug: stale.slug } })).toBeNull();
    expect(await prisma.adminUser.findUnique({ where: { email: stale.email } })).toBeNull();
    expect(await prisma.company.findUnique({ where: { slug: fresh.slug } })).not.toBeNull();
    expect(await prisma.company.findUnique({ where: { id: verifiedCo.id } })).not.toBeNull();
  });
});

describe("forgot password", () => {
  async function verifiedUser() {
    const body = signupBody();
    await httpPost("/api/admin/auth/signup").send(body).expect(201);
    await prisma.adminUser.update({ where: { email: body.email }, data: { emailVerifiedAt: new Date() } });
    sent.length = 0;
    return body;
  }
  const resetLink = () => {
    const m = String(sent.at(-1)!.message.text).match(/reset-password\?token=([A-Za-z0-9_-]+)/);
    expect(m).not.toBeNull();
    return m![1];
  };

  it("signup-status reports whether reset emails can be sent", async () => {
    expect((await httpGet("/api/admin/auth/signup-status")).body.passwordResetEnabled).toBe(true);
    await prisma.platformSettings.update({ where: { id: "singleton" }, data: { smtpHost: null } });
    expect((await httpGet("/api/admin/auth/signup-status")).body.passwordResetEnabled).toBe(false);
  });

  it("answers identically for unknown and known emails, and only emails the real account", async () => {
    const user = await verifiedUser();
    const unknown = await httpPost("/api/admin/auth/forgot-password").send({ email: `nobody-${RUN_TAG}@example.com` });
    const known = await httpPost("/api/admin/auth/forgot-password").send({ email: user.email });
    expect(unknown.status).toBe(200);
    expect(known.status).toBe(200);
    expect(unknown.body).toEqual(known.body);
    expect(sent).toHaveLength(1);
    expect(sent[0].message.to).toBe(user.email);
    expect(String(sent[0].message.text)).toContain("https://adms.example.test/admin/reset-password?token=");
  });

  it("resets the password once, signs in, and the old password stops working", async () => {
    const user = await verifiedUser();
    await httpPost("/api/admin/auth/forgot-password").send({ email: user.email }).expect(200);
    const token = resetLink();

    const short = await httpPost("/api/admin/auth/reset-password").send({ token, password: "short" });
    expect(short.status).toBe(400);

    const ok = await httpPost("/api/admin/auth/reset-password").send({ token, password: "brand-new-pass" });
    expect(ok.status).toBe(200);
    expect(String(ok.headers["set-cookie"])).toContain(`${config.adminSessionCookieName}=`);

    expect((await httpPost("/api/admin/auth/reset-password").send({ token, password: "another-pass1" })).status).toBe(400);
    expect((await httpPost("/api/admin/auth/login").send({ email: user.email, password: user.password })).status).toBe(401);
    expect((await httpPost("/api/admin/auth/login").send({ email: user.email, password: "brand-new-pass" })).status).toBe(200);
  });

  it("verifies an unverified account, since the link proves inbox ownership", async () => {
    const body = signupBody();
    await httpPost("/api/admin/auth/signup").send(body).expect(201);
    await httpPost("/api/admin/auth/forgot-password").send({ email: body.email }).expect(200);
    await httpPost("/api/admin/auth/reset-password").send({ token: resetLink(), password: "brand-new-pass" }).expect(200);
    const user = await prisma.adminUser.findUniqueOrThrow({ where: { email: body.email } });
    expect(user.emailVerifiedAt).not.toBeNull();
  });

  it("rejects an expired link", async () => {
    const user = await verifiedUser();
    await httpPost("/api/admin/auth/forgot-password").send({ email: user.email }).expect(200);
    const token = resetLink();
    await prisma.adminUser.update({ where: { email: user.email }, data: { passwordResetExpiresAt: new Date(Date.now() - 1000) } });
    const res = await httpPost("/api/admin/auth/reset-password").send({ token, password: "brand-new-pass" });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("INVALID_TOKEN");
  });

  it("silently skips a repeat request inside the cooldown", async () => {
    const user = await verifiedUser();
    await httpPost("/api/admin/auth/forgot-password").send({ email: user.email }).expect(200);
    await httpPost("/api/admin/auth/forgot-password").send({ email: user.email }).expect(200);
    expect(sent).toHaveLength(1);
  });

  it("still answers 200 when sending fails, so it doesn't reveal the account", async () => {
    const user = await verifiedUser();
    failSend = true;
    const res = await httpPost("/api/admin/auth/forgot-password").send({ email: user.email });
    expect(res.status).toBe(200);
  });

  it("returns 503 when mail isn't configured", async () => {
    await prisma.platformSettings.update({ where: { id: "singleton" }, data: { publicBaseUrl: null } });
    const res = await httpPost("/api/admin/auth/forgot-password").send({ email: "x@example.com" });
    expect(res.status).toBe(503);
  });
});

describe("admin users list shows verification state", () => {
  it("returns emailVerifiedAt: null for an unverified signup and a date for a verified admin", async () => {
    const body = signupBody();
    await httpPost("/api/admin/auth/signup").send(body).expect(201);
    const list = async (search: string) =>
      (await httpGet(`/api/admin/admin-users?search=${encodeURIComponent(search)}`).set("Cookie", superAdmin.cookie)).body
        .adminUsers as { email: string; emailVerifiedAt: string | null }[];

    const [unverified] = await list(body.email);
    expect(unverified.email).toBe(body.email);
    expect(unverified.emailVerifiedAt).toBeNull();

    const [verified] = await list(adminA.email);
    expect(verified.emailVerifiedAt).not.toBeNull();
  });
});

// What production looks like right after the upgrade: accounts and sessions
// that predate email verification, rows written by the previous server
// version while the deploy rolls, and browsers still running the previous
// admin UI. None of them may be locked out, cleaned up, or start failing.
describe("upgrade safety (existing users and sessions)", () => {
  // An account exactly as the previous server writes it: no verification
  // columns set at all (emailVerifiedAt and emailVerificationSentAt null).
  async function legacyAdmin(companyId: string | null, role: "SUPER_ADMIN" | "COMPANY_ADMIN" = "COMPANY_ADMIN") {
    const email = `legacy-${RUN_TAG}-${++seq}@example.com`;
    const password = "legacy-password-1";
    const user = await prisma.adminUser.create({
      data: { email, passwordHash: await bcrypt.hash(password, 4), role, companyId },
    });
    expect(user.emailVerifiedAt).toBeNull();
    expect(user.emailVerificationSentAt).toBeNull();
    return { user, email, password };
  }

  it("a session token issued before the upgrade keeps working on protected routes", async () => {
    const { user } = await legacyAdmin(companyA.id);
    // Signed exactly as the previous release did: same secret, same payload
    // shape, same library - jwt.ts and requireAdminAuth.ts are unchanged.
    const oldToken = jwt.sign(
      { sub: user.id, email: user.email, role: "COMPANY_ADMIN", companyId: companyA.id },
      config.jwtSecret,
      { expiresIn: "12h" }
    );
    const cookie = `${config.adminSessionCookieName}=${oldToken}`;
    const me = await httpGet("/api/admin/auth/me").set("Cookie", cookie);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(user.email);
    expect((await httpGet("/api/admin/devices").set("Cookie", cookie)).status).toBe(200);
  });

  it("an account written by the previous server version can still log in with its password", async () => {
    const { email, password } = await legacyAdmin(companyA.id);
    const res = await httpPost("/api/admin/auth/login").send({ email, password });
    expect(res.status).toBe(200);
    expect(String(res.headers["set-cookie"])).toContain(`${config.adminSessionCookieName}=`);
  });

  it("a legacy super admin can still log in", async () => {
    const { email, password } = await legacyAdmin(null, "SUPER_ADMIN");
    expect((await httpPost("/api/admin/auth/login").send({ email, password })).status).toBe(200);
  });

  it("the cleanup never deletes an old company whose admins predate verification, even with no devices", async () => {
    const company = await createCompany();
    await legacyAdmin(company.id);
    await prisma.company.update({
      where: { id: company.id },
      data: { createdAt: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000) },
    });
    await runRetentionSweep();
    expect(await prisma.company.findUnique({ where: { id: company.id } })).not.toBeNull();
  });

  it("legacy accounts show as verified in the admin users list", async () => {
    const { email } = await legacyAdmin(companyA.id);
    const res = await httpGet(`/api/admin/admin-users?search=${encodeURIComponent(email)}`).set("Cookie", superAdmin.cookie);
    expect(res.body.adminUsers[0].emailVerified).toBe(true);
  });

  it("a save from the previous admin UI (sends every field) still works before SMTP is configured", async () => {
    await configureMail({ smtpHost: null, publicBaseUrl: null });
    const res = await httpPatch("/api/admin/settings")
      .set("Cookie", superAdmin.cookie)
      .send({ signupsEnabled: true, dataRetentionDays: 30, webhookMaxAttempts: 5, webhookTimeoutMs: 8000 });
    expect(res.status).toBe(200);
  });

  it("turning signups back on (from off) without mail is still refused", async () => {
    await configureMail({ smtpHost: null, publicBaseUrl: null, signupsEnabled: false });
    const res = await httpPatch("/api/admin/settings").set("Cookie", superAdmin.cookie).send({ signupsEnabled: true });
    expect(res.status).toBe(400);
  });

  it("signup-status keeps the old signupsEnabled field (new fields are additions)", async () => {
    const res = await httpGet("/api/admin/auth/signup-status");
    expect(typeof res.body.signupsEnabled).toBe("boolean");
  });
});
