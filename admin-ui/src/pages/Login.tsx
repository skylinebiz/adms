import { FormEvent, useEffect, useState } from "react";
import { SETUP_VIDEO_URL } from "../utils/links";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { api, ApiError } from "../api";

export default function Login() {
  const { user, loading, login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Set when the password was right but the email isn't verified yet.
  const [unverified, setUnverified] = useState(false);
  const [resendState, setResendState] = useState<"idle" | "sending" | "sent">("idle");
  // Hidden until confirmed enabled, so the link doesn't flash and vanish.
  const [signupsEnabled, setSignupsEnabled] = useState(false);
  const [passwordResetEnabled, setPasswordResetEnabled] = useState(false);

  useEffect(() => {
    api
      .getSignupStatus()
      .then(({ signupsEnabled, passwordResetEnabled }) => {
        setSignupsEnabled(signupsEnabled);
        setPasswordResetEnabled(passwordResetEnabled);
      })
      .catch(() => setSignupsEnabled(false));
  }, []);

  if (!loading && user) return <Navigate to="/" replace />;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setUnverified(false);
    setResendState("idle");
    setSubmitting(true);
    try {
      await login(email, password);
      navigate("/");
    } catch (err) {
      setUnverified(err instanceof ApiError && err.code === "EMAIL_NOT_VERIFIED");
      setError(err instanceof ApiError ? err.message : "Login failed");
    } finally {
      setSubmitting(false);
    }
  }

  async function onResend() {
    setResendState("sending");
    try {
      await api.resendVerification(email, password);
      setError(null);
      setResendState("sent");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not send the email");
      setResendState("idle");
    }
  }

  return (
    <div className="login-page">
      <form className="login-box" onSubmit={onSubmit}>
        <h1>ADMS Admin Login</h1>
        {error && <div className="error-banner">{error}</div>}
        {unverified && (
          <div style={{ marginBottom: 12 }}>
            {resendState === "sent" ? (
              <p className="success-text">New verification email sent to {email}. Check your inbox and spam folder.</p>
            ) : (
              <button
                type="button"
                className="btn"
                onClick={onResend}
                disabled={resendState === "sending"}
                style={{ width: "100%" }}
              >
                {resendState === "sending" ? "Sending…" : "Resend verification email"}
              </button>
            )}
          </div>
        )}
        <div className="field">
          <label>Email</label>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
        </div>
        <div className="field">
          <label>Password</label>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          {passwordResetEnabled && (
            <div style={{ marginTop: 6, textAlign: "right", fontSize: 13 }}>
              <Link to="/forgot-password">Forgot password?</Link>
            </div>
          )}
        </div>
        <button className="btn btn-primary" type="submit" disabled={submitting} style={{ width: "100%" }}>
          {submitting ? "Signing in…" : "Sign in"}
        </button>
        <p className="muted" style={{ marginTop: 12, textAlign: "center" }}>
          <a href={SETUP_VIDEO_URL} target="_blank" rel="noopener noreferrer">
            Watch the setup demo video
          </a>
        </p>
        {signupsEnabled && (
          <p className="muted" style={{ marginTop: 12, textAlign: "center" }}>
            New here? <Link to="/signup">Create a company</Link>
          </p>
        )}
      </form>
    </div>
  );
}
