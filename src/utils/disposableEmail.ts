import { DISPOSABLE_EMAIL_DOMAINS } from "./disposableEmailDomains.generated";

// Throwaway-inbox providers (mailinator.com, guerrillamail.com, ...) are
// refused at public signup. The list is vendored; refresh it with
// `node scripts/update-disposable-domains.mjs`. This only catches known
// throwaway services - a real-but-fake address like abcd@gmail.com is
// caught by email verification instead.
const BLOCKED = new Set(DISPOSABLE_EMAIL_DOMAINS.split("\n"));

export function emailDomain(email: string): string {
  const at = email.lastIndexOf("@");
  return at === -1 ? "" : email.slice(at + 1).trim().toLowerCase().replace(/\.$/, "");
}

// Matches the domain itself and any parent domain, so a subdomain of a
// listed provider (x.mailinator.com) is caught too.
export function isDisposableEmail(email: string): boolean {
  const labels = emailDomain(email).split(".");
  for (let i = 0; i < labels.length - 1; i++) {
    if (BLOCKED.has(labels.slice(i).join("."))) return true;
  }
  return false;
}
