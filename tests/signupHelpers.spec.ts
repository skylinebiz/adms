import { describe, expect, it } from "vitest";
import { emailDomain, isDisposableEmail } from "../src/utils/disposableEmail";
import { decryptSecret, encryptSecret } from "../src/utils/secretBox";
import { buildVerificationEmail } from "../src/utils/emailVerification";

describe("isDisposableEmail", () => {
  it.each([
    ["a@mailinator.com", true],
    ["a@MAILINATOR.com", true],
    ["a@foo.mailinator.com", true],
    ["a@yopmail.com", true],
    ["a@gmail.com", false],
    ["a@skylinebiz.in", false],
    // A listed name as a label of an unrelated domain doesn't match.
    ["a@mailinator.com.example.org", false],
  ])("%s -> %s", (email, expected) => {
    expect(isDisposableEmail(email)).toBe(expected);
  });

  it("extracts the domain", () => {
    expect(emailDomain("x@Example.COM.")).toBe("example.com");
  });
});

describe("secretBox", () => {
  it("round-trips and uses a fresh IV each time", () => {
    const a = encryptSecret("hunter2");
    const b = encryptSecret("hunter2");
    expect(a).not.toBe(b);
    expect(a).not.toContain("hunter2");
    expect(decryptSecret(a)).toBe("hunter2");
  });

  it("returns null for tampered, malformed or empty input", () => {
    const enc = encryptSecret("hunter2");
    const parts = enc.split(":");
    parts[3] = Buffer.from("tampered").toString("base64");
    expect(decryptSecret(parts.join(":"))).toBeNull();
    expect(decryptSecret("garbage")).toBeNull();
    expect(decryptSecret(null)).toBeNull();
  });
});

describe("buildVerificationEmail", () => {
  it("escapes the company name in HTML and builds the admin link", () => {
    const mail = buildVerificationEmail({
      to: "a@example.com",
      publicBaseUrl: "https://adms.example.com/",
      token: "abc_-123",
      companyName: "<script>x</script>",
    });
    expect(mail.text).toContain("https://adms.example.com/admin/verify-email?token=abc_-123");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain("&lt;script&gt;");
  });
});
