-- Email verification for public signups.
ALTER TABLE "admin_users" ADD COLUMN "emailVerifiedAt" TIMESTAMP(3),
ADD COLUMN "emailVerificationTokenHash" TEXT,
ADD COLUMN "emailVerificationExpiresAt" TIMESTAMP(3),
ADD COLUMN "emailVerificationSentAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "admin_users_emailVerificationTokenHash_key" ON "admin_users"("emailVerificationTokenHash");

-- Every account that exists before this migration is treated as verified,
-- so nobody is locked out and the unverified-signup cleanup never touches
-- an existing company.
UPDATE "admin_users" SET "emailVerifiedAt" = "createdAt" WHERE "emailVerifiedAt" IS NULL;

-- Outgoing mail (SMTP), public URL for email links, and Cloudflare Turnstile.
ALTER TABLE "platform_settings" ADD COLUMN "publicBaseUrl" TEXT,
ADD COLUMN "smtpHost" TEXT,
ADD COLUMN "smtpPort" INTEGER,
ADD COLUMN "smtpSecurity" TEXT,
ADD COLUMN "smtpUser" TEXT,
ADD COLUMN "smtpPasswordEnc" TEXT,
ADD COLUMN "smtpFromEmail" TEXT,
ADD COLUMN "smtpFromName" TEXT,
ADD COLUMN "turnstileSiteKey" TEXT,
ADD COLUMN "turnstileSecretKeyEnc" TEXT;
