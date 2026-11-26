import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { api, ApiError } from "../api";

// Landing page for the link in the signup verification email. Posts the
// token once; on success the server sets the session cookie.
export default function VerifyEmail() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const { refresh } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(token ? null : "This verification link is incomplete.");
  // StrictMode runs effects twice in development; the token is single use.
  const sent = useRef(false);

  useEffect(() => {
    if (!token || sent.current) return;
    sent.current = true;
    api
      .verifyEmail(token)
      .then(async () => {
        await refresh();
        navigate("/", { replace: true });
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Verification failed"));
  }, [token, refresh, navigate]);

  return (
    <div className="login-page">
      <div className="login-box">
        <h1>Email verification</h1>
        {error ? (
          <>
            <div className="error-banner">{error}</div>
            <p className="muted" style={{ marginTop: 12, textAlign: "center" }}>
              <Link to="/login">Go to sign in</Link>
            </p>
          </>
        ) : (
          <p className="muted">Verifying your email…</p>
        )}
      </div>
    </div>
  );
}
