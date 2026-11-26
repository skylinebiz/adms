import { FormEvent, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../api";

// Asks for an email and sends a reset link. The server answers the same
// way whether or not the account exists.
export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const { message } = await api.forgotPassword(email);
      setDone(message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Request failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="login-page">
      <form className="login-box" onSubmit={onSubmit}>
        <h1>Reset your password</h1>
        {done ? (
          <>
            <p>{done}</p>
            <p className="muted">The link works for 60 minutes. Check your spam folder if it doesn't arrive.</p>
          </>
        ) : (
          <>
            {error && <div className="error-banner">{error}</div>}
            <p className="muted">Enter your account's email and we'll send you a link to choose a new password.</p>
            <div className="field">
              <label>Email</label>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
            </div>
            <button className="btn btn-primary" type="submit" disabled={submitting} style={{ width: "100%" }}>
              {submitting ? "Sending…" : "Send reset link"}
            </button>
          </>
        )}
        <p className="muted" style={{ marginTop: 12, textAlign: "center" }}>
          <Link to="/login">Back to sign in</Link>
        </p>
      </form>
    </div>
  );
}
