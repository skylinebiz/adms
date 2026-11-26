import { FormEvent, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { api, ApiError } from "../api";

// Landing page for the emailed reset link. On success the server signs
// the user in.
export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const { refresh } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(token ? null : "This reset link is incomplete.");
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError("Password and confirmation do not match");
      return;
    }
    setSubmitting(true);
    try {
      await api.resetPassword(token, password);
      await refresh();
      navigate("/", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Password reset failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="login-page">
      <form className="login-box" onSubmit={onSubmit}>
        <h1>Choose a new password</h1>
        {error && <div className="error-banner">{error}</div>}
        <div className="field">
          <label>New password</label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={8}
            autoComplete="new-password"
            required
            autoFocus
            disabled={!token}
          />
        </div>
        <div className="field">
          <label>Confirm new password</label>
          <input
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            minLength={8}
            autoComplete="new-password"
            required
            disabled={!token}
          />
          {confirmPassword && password !== confirmPassword && (
            <div className="muted" style={{ marginTop: 4 }}>
              Passwords do not match
            </div>
          )}
        </div>
        <button className="btn btn-primary" type="submit" disabled={submitting || !token} style={{ width: "100%" }}>
          {submitting ? "Saving…" : "Set new password"}
        </button>
        <p className="muted" style={{ marginTop: 12, textAlign: "center" }}>
          <Link to="/forgot-password">Request a new link</Link> · <Link to="/login">Sign in</Link>
        </p>
      </form>
    </div>
  );
}
