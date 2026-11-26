import { FormEvent, useEffect, useRef, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { api, ApiError } from "../api";
import { slugify } from "../utils/slug";
import Turnstile, { TurnstileHandle } from "../components/Turnstile";

export default function Signup() {
  const { user, loading } = useAuth();
  const [companyName, setCompanyName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // null while loading. A failed status check falls back to showing the
  // form - the server still refuses the actual signup if it's disabled.
  const [signupsEnabled, setSignupsEnabled] = useState<boolean | null>(null);
  const [turnstileSiteKey, setTurnstileSiteKey] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const turnstile = useRef<TurnstileHandle>(null);
  // Honeypot: hidden from people, filled in by form-filling bots.
  const [website, setWebsite] = useState("");
  // Set once the account is created and the verification email is sent.
  const [sentTo, setSentTo] = useState<string | null>(null);

  useEffect(() => {
    api
      .getSignupStatus()
      .then(({ signupsEnabled, turnstileSiteKey }) => {
        setSignupsEnabled(signupsEnabled);
        setTurnstileSiteKey(turnstileSiteKey);
      })
      .catch(() => setSignupsEnabled(true));
  }, []);

  if (!loading && user) return <Navigate to="/" replace />;

  function onCompanyNameChange(value: string) {
    setCompanyName(value);
    if (!slugTouched) setSlug(slugify(value));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError("Password and confirmation do not match");
      return;
    }
    if (turnstileSiteKey && !turnstileToken) {
      setError("Please complete the security check");
      return;
    }
    setSubmitting(true);
    try {
      const result = await api.signup({
        companyName,
        slug,
        email,
        password,
        turnstileToken: turnstileToken ?? undefined,
        website: website || undefined,
      });
      setSentTo(result.email);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Signup failed");
      // A Turnstile token is single use, even when the signup failed.
      turnstile.current?.reset();
    } finally {
      setSubmitting(false);
    }
  }

  if (signupsEnabled === null) {
    return (
      <div className="login-page">
        <div className="login-box">
          <p className="muted">Loading…</p>
        </div>
      </div>
    );
  }

  if (sentTo !== null) {
    return (
      <div className="login-page">
        <div className="login-box">
          <h1>Check your inbox</h1>
          <p>
            We sent a verification link to <strong>{sentTo}</strong>. Click it to finish creating your company.
          </p>
          <p className="muted">
            The link works for 24 hours. If it doesn't arrive, check your spam folder, or sign in with your email and
            password to send a new one. Unverified signups are removed after 48 hours.
          </p>
          <p className="muted" style={{ marginTop: 12, textAlign: "center" }}>
            <Link to="/login">Go to sign in</Link>
          </p>
        </div>
      </div>
    );
  }

  if (!signupsEnabled) {
    return (
      <div className="login-page">
        <div className="login-box">
          <h1>Signups disabled</h1>
          <p className="muted">
            New company signups are currently turned off. Contact the platform administrator if you need an
            account.
          </p>
          <p className="muted" style={{ marginTop: 12, textAlign: "center" }}>
            Already have an account? <Link to="/login">Sign in</Link>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="login-page">
      <form className="login-box" onSubmit={onSubmit}>
        <h1>Create your company</h1>
        {error && <div className="error-banner">{error}</div>}
        <div className="field">
          <label>Company name</label>
          <input value={companyName} onChange={(e) => onCompanyNameChange(e.target.value)} required autoFocus />
        </div>
        <div className="field">
          <label>Company URL</label>
          <div className="muted" style={{ marginBottom: 6 }}>
            This becomes the address your devices point at:{" "}
            <code className="mono">
              {window.location.origin}/{slug || "your-company"}/&lt;device-secret&gt;
            </code>
          </div>
          <input
            value={slug}
            onChange={(e) => {
              setSlug(slugify(e.target.value));
              setSlugTouched(true);
            }}
            pattern="[a-z0-9]+(-[a-z0-9]+)*"
            minLength={3}
            maxLength={63}
            required
          />
        </div>
        <div className="field">
          <label>Email</label>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div className="field">
          <label>Password</label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={8}
            autoComplete="new-password"
            required
          />
        </div>
        <div className="field">
          <label>Confirm password</label>
          <input
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            minLength={8}
            autoComplete="new-password"
            required
          />
          {confirmPassword && password !== confirmPassword && (
            <div className="muted" style={{ marginTop: 4 }}>
              Passwords do not match
            </div>
          )}
        </div>
        {/* Honeypot - off-screen and skipped by keyboard and screen readers. */}
        <div aria-hidden="true" style={{ position: "absolute", left: "-10000px", width: 1, height: 1, overflow: "hidden" }}>
          <label>
            Website
            <input
              name="website"
              tabIndex={-1}
              autoComplete="off"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
            />
          </label>
        </div>
        {turnstileSiteKey && (
          <Turnstile ref={turnstile} siteKey={turnstileSiteKey} onToken={setTurnstileToken} onError={setError} />
        )}
        <button className="btn btn-primary" type="submit" disabled={submitting} style={{ width: "100%" }}>
          {submitting ? "Creating…" : "Create company"}
        </button>
        <p className="muted" style={{ marginTop: 12, textAlign: "center" }}>
          Already have an account? <Link to="/login">Sign in</Link>
        </p>
      </form>
    </div>
  );
}
