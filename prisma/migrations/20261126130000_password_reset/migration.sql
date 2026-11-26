-- Forgot-password flow: single-use reset token (hashed), expiry, last send time.
ALTER TABLE "admin_users" ADD COLUMN "passwordResetTokenHash" TEXT,
ADD COLUMN "passwordResetExpiresAt" TIMESTAMP(3),
ADD COLUMN "passwordResetSentAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "admin_users_passwordResetTokenHash_key" ON "admin_users"("passwordResetTokenHash");
