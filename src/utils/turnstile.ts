// Cloudflare Turnstile (CAPTCHA) on the public signup form. Optional: only
// enforced when both keys are set in Settings.
const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TIMEOUT_MS = 10_000;

interface SiteverifyResponse {
  success: boolean;
  "error-codes"?: string[];
}

async function siteverify(secret: string, token: string, remoteIp?: string): Promise<SiteverifyResponse> {
  const body = new URLSearchParams({ secret, response: token });
  if (remoteIp) body.set("remoteip", remoteIp);
  const res = await fetch(VERIFY_URL, { method: "POST", body, signal: AbortSignal.timeout(TIMEOUT_MS) });
  return (await res.json()) as SiteverifyResponse;
}

// False on any failure, including Cloudflare being unreachable: signup
// fails closed while a CAPTCHA is configured.
export async function verifyTurnstileToken(secret: string, token: string, remoteIp?: string): Promise<boolean> {
  try {
    return (await siteverify(secret, token, remoteIp)).success === true;
  } catch {
    return false;
  }
}

// Checks a secret key before it's saved. A deliberately bogus token gets
// "invalid-input-response" for a good secret and "invalid-input-secret"
// for a bad one.
export async function checkTurnstileSecret(secret: string): Promise<"ok" | "invalid" | "unreachable"> {
  try {
    const result = await siteverify(secret, "adms-settings-key-check");
    return result["error-codes"]?.includes("invalid-input-secret") ? "invalid" : "ok";
  } catch {
    return "unreachable";
  }
}
