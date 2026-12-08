-- Billing on client authorizations (2026-12-08).
-- Idempotent: ADD COLUMN IF NOT EXISTS only. Adds nullable/defaulted columns;
-- touches no existing data.

ALTER TABLE "ClientAuthorization" ADD COLUMN IF NOT EXISTS "ratePerUnit" DOUBLE PRECISION;

ALTER TABLE "ClientAuthorizationUsage" ADD COLUMN IF NOT EXISTS "billed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ClientAuthorizationUsage" ADD COLUMN IF NOT EXISTS "billedDate" TIMESTAMP(3);
ALTER TABLE "ClientAuthorizationUsage" ADD COLUMN IF NOT EXISTS "billedAmount" DOUBLE PRECISION;
