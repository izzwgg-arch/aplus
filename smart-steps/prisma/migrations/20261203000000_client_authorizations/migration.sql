-- Client insurance authorizations + manually entered usage (2026-12-03).
-- Idempotent: safe to re-run (IF NOT EXISTS on tables/indexes, catalog check
-- before each foreign key). Adds two new tables; touches no existing data.

CREATE TABLE IF NOT EXISTS "ClientAuthorization" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "cptCode" TEXT,
    "serviceType" TEXT,
    "authorizedHours" DOUBLE PRECISION NOT NULL,
    "enteredAs" TEXT NOT NULL DEFAULT 'HOURS',
    "minutesPerUnit" INTEGER NOT NULL DEFAULT 15,
    "authNumber" TEXT,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ClientAuthorization_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ClientAuthorizationUsage" (
    "id" TEXT NOT NULL,
    "authorizationId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "hours" DOUBLE PRECISION NOT NULL,
    "enteredAs" TEXT NOT NULL DEFAULT 'HOURS',
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ClientAuthorizationUsage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ClientAuthorization_clientId_idx" ON "ClientAuthorization"("clientId");
CREATE INDEX IF NOT EXISTS "ClientAuthorizationUsage_authorizationId_idx" ON "ClientAuthorizationUsage"("authorizationId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ClientAuthorization_clientId_fkey') THEN
    ALTER TABLE "ClientAuthorization" ADD CONSTRAINT "ClientAuthorization_clientId_fkey"
      FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ClientAuthorizationUsage_authorizationId_fkey') THEN
    ALTER TABLE "ClientAuthorizationUsage" ADD CONSTRAINT "ClientAuthorizationUsage_authorizationId_fkey"
      FOREIGN KEY ("authorizationId") REFERENCES "ClientAuthorization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
