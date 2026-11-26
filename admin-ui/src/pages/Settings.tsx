import { FormEvent, useEffect, useState } from "react";
import { api, ApiError, PlatformSettings, SettingsUpdate, SmtpFields, SmtpSecurity } from "../api";
import { useAuth } from "../context/AuthContext";
import {
  DATE_FORMAT_OPTIONS,
  DateFormatId,
  formatDateTime,
  getDateFormatPreference,
  getTimeFormatPreference,
  setDateFormatPreference,
  setTimeFormatPreference,
  TIME_FORMAT_OPTIONS,
  TimeFormatId,
} from "../utils/dateFormat";

const MIN_DAYS = 1;
const MAX_DAYS = 3650;
const MIN_ATTEMPTS = 1;
const MAX_ATTEMPTS = 50;
const MIN_TIMEOUT_MS = 1000;
const MAX_TIMEOUT_MS = 120_000;

const DEFAULT_PORTS: Record<SmtpSecurity, string> = { ssl: "465", starttls: "587", none: "25" };

// Text inputs hold "" for "not set"; the API uses null.
const orNull = (v: string) => (v.trim() === "" ? null : v.trim());

export default function Settings() {
  const { user } = useAuth();
  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [signupsEnabled, setSignupsEnabled] = useState(true);
  const [publicBaseUrl, setPublicBaseUrl] = useState("");
  const [smtpHost, setSmtpHost] = useState("");
  const [smtpPort, setSmtpPort] = useState("");
  const [smtpSecurity, setSmtpSecurity] = useState<SmtpSecurity>("ssl");
  const [smtpUser, setSmtpUser] = useState("");
  // Never loaded from the server; blank keeps the saved password.
  const [smtpPassword, setSmtpPassword] = useState("");
  const [smtpFromEmail, setSmtpFromEmail] = useState("");
  const [smtpFromName, setSmtpFromName] = useState("");
  const [testTo, setTestTo] = useState("");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  // The SMTP values that last passed a test send; Save needs a match.
  const [testedSignature, setTestedSignature] = useState<string | null>(null);
  const [turnstileSiteKey, setTurnstileSiteKey] = useState("");
  // Never loaded from the server; blank keeps the saved key.
  const [turnstileSecretKey, setTurnstileSecretKey] = useState("");
  const [dataRetentionDays, setDataRetentionDays] = useState("");
  const [webhookMaxAttempts, setWebhookMaxAttempts] = useState("");
  const [webhookTimeoutMs, setWebhookTimeoutMs] = useState("");
  // UI-only display preference - stored in this browser's localStorage
  // (see utils/dateFormat.ts), never sent to the server. Applies to every
  // date/time shown across the admin panel, not just this page.
  const [savedDateFormat, setSavedDateFormat] = useState<DateFormatId>(getDateFormatPreference());
  const [savedTimeFormat, setSavedTimeFormat] = useState<TimeFormatId>(getTimeFormatPreference());
  const [dateFormat, setDateFormat] = useState<DateFormatId>(savedDateFormat);
  const [timeFormat, setTimeFormat] = useState<TimeFormatId>(savedTimeFormat);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  function applyServerSettings(s: PlatformSettings) {
    setSettings(s);
    setSignupsEnabled(s.signupsEnabled);
    setDataRetentionDays(String(s.dataRetentionDays));
    setWebhookMaxAttempts(String(s.webhookMaxAttempts));
    setWebhookTimeoutMs(String(s.webhookTimeoutMs));
    setPublicBaseUrl(s.publicBaseUrl ?? "");
    setSmtpHost(s.smtpHost ?? "");
    setSmtpPort(s.smtpPort ? String(s.smtpPort) : "");
    setSmtpSecurity(s.smtpSecurity ?? "ssl");
    setSmtpUser(s.smtpUser ?? "");
    setSmtpPassword("");
    setSmtpFromEmail(s.smtpFromEmail ?? "");
    setSmtpFromName(s.smtpFromName ?? "");
    setTurnstileSiteKey(s.turnstileSiteKey ?? "");
    setTurnstileSecretKey("");
  }

  const smtpCleared = smtpHost.trim() === "";
  const smtpPayload: SmtpFields = smtpCleared
    ? {
        smtpHost: null,
        smtpPort: null,
        smtpSecurity: null,
        smtpUser: null,
        smtpPassword: null,
        smtpFromEmail: null,
        smtpFromName: null,
      }
    : {
        smtpHost: smtpHost.trim(),
        smtpPort: Number(smtpPort),
        smtpSecurity,
        smtpUser: orNull(smtpUser),
        ...(smtpPassword ? { smtpPassword } : {}),
        smtpFromEmail: orNull(smtpFromEmail),
        smtpFromName: orNull(smtpFromName),
      };
  const smtpSignature = JSON.stringify(smtpPayload);
  const smtpDirty =
    settings !== null &&
    (smtpHost.trim() !== (settings.smtpHost ?? "") ||
      (!smtpCleared &&
        (smtpPort !== (settings.smtpPort ? String(settings.smtpPort) : "") ||
          smtpSecurity !== (settings.smtpSecurity ?? "ssl") ||
          smtpUser.trim() !== (settings.smtpUser ?? "") ||
          smtpPassword !== "" ||
          smtpFromEmail.trim() !== (settings.smtpFromEmail ?? "") ||
          smtpFromName.trim() !== (settings.smtpFromName ?? ""))));
  // Changed SMTP values must pass a test send before they can be saved
  // (the server re-checks the connection on save as well).
  const smtpNeedsTest = smtpDirty && !smtpCleared && testedSignature !== smtpSignature;
  const turnstileDirty =
    settings !== null && (turnstileSiteKey.trim() !== (settings.turnstileSiteKey ?? "") || turnstileSecretKey !== "");
  const publicUrlDirty =
    settings !== null && publicBaseUrl.trim().replace(/\/+$/, "") !== (settings.publicBaseUrl ?? "");
  // What the form would leave configured - for the signups warning.
  const mailWillWork = !smtpCleared && publicBaseUrl.trim() !== "";

  function onSecurityChange(mode: SmtpSecurity) {
    // Move the port along with the mode unless it was customised.
    if (smtpPort === "" || Object.values(DEFAULT_PORTS).includes(smtpPort)) setSmtpPort(DEFAULT_PORTS[mode]);
    setSmtpSecurity(mode);
  }

  async function onTestSmtp() {
    setTestResult(null);
    if (smtpCleared || !smtpPort || !smtpFromEmail.trim()) {
      setTestResult({ ok: false, message: "Fill in host, port and from address first." });
      return;
    }
    setTesting(true);
    const signature = smtpSignature;
    try {
      const { to } = await api.testSmtp({
        ...smtpPayload,
        smtpHost: smtpHost.trim(),
        smtpPort: Number(smtpPort),
        to: orNull(testTo) ?? undefined,
      });
      setTestedSignature(signature);
      setTestResult({ ok: true, message: `Test email sent to ${to}. Check that it arrived, then Save.` });
    } catch (err) {
      setTestedSignature(null);
      setTestResult({ ok: false, message: err instanceof ApiError ? err.message : "SMTP test failed" });
    } finally {
      setTesting(false);
    }
  }

  useEffect(() => {
    api
      .getSettings()
      .then(({ settings }) => applyServerSettings(settings))
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : "Failed to load settings"))
      .finally(() => setLoading(false));
  }, []);

  const serverDirty =
    settings !== null &&
    (smtpDirty ||
      turnstileDirty ||
      publicUrlDirty ||
      signupsEnabled !== settings.signupsEnabled ||
      dataRetentionDays !== String(settings.dataRetentionDays) ||
      webhookMaxAttempts !== String(settings.webhookMaxAttempts) ||
      webhookTimeoutMs !== String(settings.webhookTimeoutMs));
  const displayDirty = dateFormat !== savedDateFormat || timeFormat !== savedTimeFormat;
  const dirty = serverDirty || displayDirty;

  // Any edit clears the previous "Saved" confirmation.
  function edit<T>(setter: (v: T) => void) {
    return (v: T) => {
      setter(v);
      setSaved(false);
    };
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);

    const days = Number(dataRetentionDays);
    const attempts = Number(webhookMaxAttempts);
    const timeoutMs = Number(webhookTimeoutMs);
    if (!Number.isInteger(days) || days < MIN_DAYS || days > MAX_DAYS) {
      setError(`Retention period must be a whole number of days between ${MIN_DAYS} and ${MAX_DAYS}`);
      return;
    }
    if (!Number.isInteger(attempts) || attempts < MIN_ATTEMPTS || attempts > MAX_ATTEMPTS) {
      setError(`Max attempts must be a whole number between ${MIN_ATTEMPTS} and ${MAX_ATTEMPTS}`);
      return;
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < MIN_TIMEOUT_MS || timeoutMs > MAX_TIMEOUT_MS) {
      setError(`Timeout must be a whole number of milliseconds between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS}`);
      return;
    }

    if (smtpNeedsTest) {
      setError("Send a test email with the new SMTP settings before saving.");
      return;
    }

    setSaving(true);
    try {
      if (serverDirty && settings) {
        // Only what changed, so an unrelated save never trips the mail checks.
        const update: SettingsUpdate = {};
        if (signupsEnabled !== settings.signupsEnabled) update.signupsEnabled = signupsEnabled;
        if (days !== settings.dataRetentionDays) update.dataRetentionDays = days;
        if (attempts !== settings.webhookMaxAttempts) update.webhookMaxAttempts = attempts;
        if (timeoutMs !== settings.webhookTimeoutMs) update.webhookTimeoutMs = timeoutMs;
        if (publicUrlDirty) update.publicBaseUrl = orNull(publicBaseUrl);
        if (smtpDirty) Object.assign(update, smtpPayload);
        if (turnstileDirty) {
          update.turnstileSiteKey = orNull(turnstileSiteKey);
          if (turnstileSecretKey.trim()) update.turnstileSecretKey = turnstileSecretKey.trim();
          else if (!turnstileSiteKey.trim()) update.turnstileSecretKey = null;
        }
        const { settings: next } = await api.updateSettings(update);
        applyServerSettings(next);
        setTestedSignature(null);
        setTestResult(null);
      }
      if (displayDirty) {
        setDateFormatPreference(dateFormat);
        setTimeFormatPreference(timeFormat);
        setSavedDateFormat(dateFormat);
        setSavedTimeFormat(timeFormat);
      }
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <h2>Settings</h2>
      <p className="muted">Platform-wide configuration — applies across every company, super admin only.</p>

      {loading ? (
        <p className="muted">Loading…</p>
      ) : loadError ? (
        <div className="error-banner">{loadError}</div>
      ) : (
        <form className="card settings-card" onSubmit={onSubmit}>
          <section className="settings-section">
            <div className="settings-section-head">
              <h3>Public signups</h3>
              <p className="muted">
                Let anyone create a new company from the signup page. When off, only a super admin can create
                companies. Existing companies are not affected.
              </p>
            </div>
            <label className="check-row">
              <input
                type="checkbox"
                checked={signupsEnabled}
                onChange={(e) => edit(setSignupsEnabled)(e.target.checked)}
              />
              Allow public signups
            </label>
            {signupsEnabled && !mailWillWork && (
              <p className="muted" style={{ marginTop: 8, marginBottom: 0 }}>
                Every signup must verify its email, so public signups need the email settings below (SMTP and public
                URL). Fill those in, or turn signups off.
              </p>
            )}
          </section>

          <section className="settings-section">
            <div className="settings-section-head">
              <h3>Email (SMTP)</h3>
              <p className="muted">
                Sends the signup verification email. Required while public signups are on, optional otherwise.
                Changes must pass a test email before they can be saved. Clear the host to remove the SMTP settings.
              </p>
              <p className="muted" style={{ marginTop: 6 }}>
                Zoho: host <code className="mono">smtp.zoho.in</code> (India accounts) or{" "}
                <code className="mono">smtp.zoho.com</code>, SSL/TLS on port 465, your full Zoho address as username,
                and its password (an app-specific password if two-factor sign-in is on). The from address must be that
                mailbox or one of its aliases.
              </p>
            </div>
            <div className="form-row">
              <div className="field" style={{ flex: 2 }}>
                <label htmlFor="smtp-host">Host</label>
                <input
                  id="smtp-host"
                  value={smtpHost}
                  placeholder="smtp.zoho.in"
                  onChange={(e) => {
                    edit(setSmtpHost)(e.target.value);
                    if (!smtpPort && e.target.value) setSmtpPort(DEFAULT_PORTS[smtpSecurity]);
                  }}
                />
              </div>
              <div className="field">
                <label htmlFor="smtp-security">Security</label>
                <select
                  id="smtp-security"
                  value={smtpSecurity}
                  onChange={(e) => edit(onSecurityChange)(e.target.value as SmtpSecurity)}
                  disabled={smtpCleared}
                >
                  <option value="ssl">SSL/TLS</option>
                  <option value="starttls">STARTTLS</option>
                  <option value="none">None (unencrypted)</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="smtp-port">Port</label>
                <input
                  id="smtp-port"
                  type="number"
                  min={1}
                  max={65535}
                  value={smtpPort}
                  onChange={(e) => edit(setSmtpPort)(e.target.value)}
                  disabled={smtpCleared}
                  required={!smtpCleared}
                />
              </div>
            </div>
            <div className="form-row" style={{ marginTop: 12 }}>
              <div className="field">
                <label htmlFor="smtp-user">Username</label>
                <input
                  id="smtp-user"
                  value={smtpUser}
                  autoComplete="off"
                  onChange={(e) => edit(setSmtpUser)(e.target.value)}
                  disabled={smtpCleared}
                />
              </div>
              <div className="field">
                <label htmlFor="smtp-password">Password</label>
                <input
                  id="smtp-password"
                  type="password"
                  value={smtpPassword}
                  autoComplete="new-password"
                  placeholder={settings?.smtpPasswordSet ? "Saved - leave blank to keep" : ""}
                  onChange={(e) => edit(setSmtpPassword)(e.target.value)}
                  disabled={smtpCleared || !smtpUser.trim()}
                />
              </div>
            </div>
            <div className="form-row" style={{ marginTop: 12 }}>
              <div className="field">
                <label htmlFor="smtp-from-email">From address</label>
                <input
                  id="smtp-from-email"
                  type="email"
                  value={smtpFromEmail}
                  placeholder="no-reply@yourdomain.com"
                  onChange={(e) => edit(setSmtpFromEmail)(e.target.value)}
                  disabled={smtpCleared}
                  required={!smtpCleared}
                />
              </div>
              <div className="field">
                <label htmlFor="smtp-from-name">From name (optional)</label>
                <input
                  id="smtp-from-name"
                  value={smtpFromName}
                  placeholder="ADMS"
                  onChange={(e) => edit(setSmtpFromName)(e.target.value)}
                  disabled={smtpCleared}
                />
              </div>
            </div>
            <div className="form-row" style={{ marginTop: 12, alignItems: "flex-end" }}>
              <div className="field">
                <label htmlFor="smtp-test-to">Send test email to</label>
                <input
                  id="smtp-test-to"
                  type="email"
                  value={testTo}
                  placeholder={user?.email ?? "you@example.com"}
                  onChange={(e) => setTestTo(e.target.value)}
                  disabled={smtpCleared}
                />
              </div>
              <button type="button" className="btn" onClick={onTestSmtp} disabled={testing || smtpCleared}>
                {testing ? "Sending…" : "Send test email"}
              </button>
            </div>
            {testResult && (
              <p className={testResult.ok ? "success-text" : "error-text"} style={{ marginTop: 10, marginBottom: 0 }}>
                {testResult.message}
              </p>
            )}
            {smtpNeedsTest && !testResult && (
              <p className="muted" style={{ marginTop: 10, marginBottom: 0 }}>
                SMTP settings changed. Send a test email before saving.
              </p>
            )}
          </section>

          <section className="settings-section">
            <div className="settings-section-head">
              <h3>Public URL</h3>
              <p className="muted">
                The address people use to reach this server. Used to build the link in verification emails.
              </p>
            </div>
            <div className="field">
              <label htmlFor="public-url">Public URL</label>
              <input
                id="public-url"
                type="url"
                value={publicBaseUrl}
                placeholder={window.location.origin}
                onChange={(e) => edit(setPublicBaseUrl)(e.target.value)}
              />
            </div>
            {publicBaseUrl.trim() === "" && (
              <button
                type="button"
                className="btn"
                style={{ marginTop: 8 }}
                onClick={() => edit(setPublicBaseUrl)(window.location.origin)}
              >
                Use {window.location.origin}
              </button>
            )}
          </section>

          <section className="settings-section">
            <div className="settings-section-head">
              <h3>Signup CAPTCHA (Cloudflare Turnstile)</h3>
              <p className="muted">
                Optional. With both keys set, the signup form shows a Turnstile check and the server verifies it. Get
                free keys in the Cloudflare dashboard under Turnstile, with this site's domain added to the widget.
                Clear both keys to turn it off.
              </p>
            </div>
            <div className="form-row">
              <div className="field">
                <label htmlFor="turnstile-site">Site key</label>
                <input
                  id="turnstile-site"
                  value={turnstileSiteKey}
                  onChange={(e) => edit(setTurnstileSiteKey)(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="turnstile-secret">Secret key</label>
                <input
                  id="turnstile-secret"
                  type="password"
                  value={turnstileSecretKey}
                  autoComplete="new-password"
                  placeholder={settings?.turnstileSecretKeySet ? "Saved - leave blank to keep" : ""}
                  onChange={(e) => edit(setTurnstileSecretKey)(e.target.value)}
                />
              </div>
            </div>
          </section>

          <section className="settings-section">
            <div className="settings-section-head">
              <h3>Data retention</h3>
              <p className="muted">
                Punches (and their webhook history), request/device logs, unregistered-device pings, and device
                command history older than this are <strong>permanently deleted</strong> hourly. Companies,
                devices, and admins are never affected.
              </p>
            </div>
            <div className="form-row">
              <div className="field">
                <label htmlFor="retention-days">Retention period (days)</label>
                <input
                  id="retention-days"
                  type="number"
                  min={MIN_DAYS}
                  max={MAX_DAYS}
                  step={1}
                  value={dataRetentionDays}
                  onChange={(e) => edit(setDataRetentionDays)(e.target.value)}
                  required
                />
              </div>
              <div className="field" aria-hidden />
            </div>
          </section>

          <section className="settings-section">
            <div className="settings-section-head">
              <h3>Webhook delivery</h3>
              <p className="muted">
                How many times each punch's webhook is attempted before it's marked "failed", and how long each
                attempt waits for a response. Applies to every company.
              </p>
            </div>
            <div className="form-row">
              <div className="field">
                <label htmlFor="webhook-attempts">Max attempts</label>
                <input
                  id="webhook-attempts"
                  type="number"
                  min={MIN_ATTEMPTS}
                  max={MAX_ATTEMPTS}
                  step={1}
                  value={webhookMaxAttempts}
                  onChange={(e) => edit(setWebhookMaxAttempts)(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="webhook-timeout">Per-attempt timeout (ms)</label>
                <input
                  id="webhook-timeout"
                  type="number"
                  min={MIN_TIMEOUT_MS}
                  max={MAX_TIMEOUT_MS}
                  step={100}
                  value={webhookTimeoutMs}
                  onChange={(e) => edit(setWebhookTimeoutMs)(e.target.value)}
                  required
                />
              </div>
            </div>
          </section>

          <section className="settings-section">
            <div className="settings-section-head">
              <h3>Date &amp; time display</h3>
              <p className="muted">
                Display-only preference saved in this browser. Doesn't change stored data or affect other admins.
              </p>
            </div>
            <div className="form-row">
              <div className="field">
                <label htmlFor="date-format">Date format</label>
                <select
                  id="date-format"
                  value={dateFormat}
                  onChange={(e) => edit(setDateFormat)(e.target.value as DateFormatId)}
                >
                  {DATE_FORMAT_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="time-format">Time format</label>
                <select
                  id="time-format"
                  value={timeFormat}
                  onChange={(e) => edit(setTimeFormat)(e.target.value as TimeFormatId)}
                >
                  {TIME_FORMAT_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <p className="muted settings-preview">
              Preview: {formatDateTime(new Date(), { dateFormat, timeFormat })}
            </p>
          </section>

          {error && <div className="error-banner">{error}</div>}

          <div className="settings-footer">
            <span className="muted">
              {saved ? (
                <span className="success-text">Settings saved.</span>
              ) : dirty ? (
                "You have unsaved changes."
              ) : settings ? (
                `Last changed: ${formatDateTime(settings.updatedAt)}`
              ) : null}
            </span>
            <button className="btn btn-primary" type="submit" disabled={saving || !dirty || smtpNeedsTest}>
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
