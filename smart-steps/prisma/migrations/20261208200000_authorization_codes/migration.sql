-- One authorization can carry several CPT codes, each with its own amount
-- (2026-12-08). The per-code fields move off "ClientAuthorization" into
-- "ClientAuthorizationCode"; every usage line now belongs to one code.
-- Idempotent: an existing single-code authorization is copied into one code
-- row (id 'mig_' || authorization id) before its old columns are dropped, and
-- each step checks the catalog first, so re-running is a no-op.

CREATE TABLE IF NOT EXISTS "ClientAuthorizationCode" (
    "id" TEXT NOT NULL,
    "authorizationId" TEXT NOT NULL,
    "cptCode" TEXT,
    "serviceType" TEXT,
    "authorizedHours" DOUBLE PRECISION NOT NULL,
    "enteredAs" TEXT NOT NULL DEFAULT 'HOURS',
    "minutesPerUnit" INTEGER NOT NULL DEFAULT 15,
    "ratePerUnit" DOUBLE PRECISION,
    "timesheetServices" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ClientAuthorizationCode_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ClientAuthorizationCode_authorizationId_idx" ON "ClientAuthorizationCode"("authorizationId");

ALTER TABLE "ClientAuthorizationUsage" ADD COLUMN IF NOT EXISTS "codeId" TEXT;

DO $$
BEGIN
  -- Copy each legacy authorization's single code, then point its usage lines at it.
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'ClientAuthorization' AND column_name = 'authorizedHours'
  ) THEN
    EXECUTE '
      INSERT INTO "ClientAuthorizationCode"
        ("id", "authorizationId", "cptCode", "serviceType", "authorizedHours", "enteredAs",
         "minutesPerUnit", "ratePerUnit", "timesheetServices", "sortOrder", "createdAt", "updatedAt")
      SELECT ''mig_'' || a."id", a."id", a."cptCode", a."serviceType", a."authorizedHours", a."enteredAs",
             a."minutesPerUnit", a."ratePerUnit", a."timesheetServices", 0, a."createdAt", a."updatedAt"
      FROM "ClientAuthorization" a
      WHERE NOT EXISTS (SELECT 1 FROM "ClientAuthorizationCode" c WHERE c."authorizationId" = a."id")';
  END IF;

  UPDATE "ClientAuthorizationUsage" u
  SET "codeId" = (
    SELECT c."id" FROM "ClientAuthorizationCode" c
    WHERE c."authorizationId" = u."authorizationId"
    ORDER BY c."sortOrder", c."createdAt" LIMIT 1
  )
  WHERE u."codeId" IS NULL;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ClientAuthorizationCode_authorizationId_fkey') THEN
    ALTER TABLE "ClientAuthorizationCode" ADD CONSTRAINT "ClientAuthorizationCode_authorizationId_fkey"
      FOREIGN KEY ("authorizationId") REFERENCES "ClientAuthorization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ClientAuthorizationUsage_codeId_fkey') THEN
    ALTER TABLE "ClientAuthorizationUsage" ADD CONSTRAINT "ClientAuthorizationUsage_codeId_fkey"
      FOREIGN KEY ("codeId") REFERENCES "ClientAuthorizationCode"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "ClientAuthorizationUsage" ALTER COLUMN "codeId" SET NOT NULL;
CREATE INDEX IF NOT EXISTS "ClientAuthorizationUsage_codeId_idx" ON "ClientAuthorizationUsage"("codeId");

ALTER TABLE "ClientAuthorization"
  DROP COLUMN IF EXISTS "cptCode",
  DROP COLUMN IF EXISTS "serviceType",
  DROP COLUMN IF EXISTS "authorizedHours",
  DROP COLUMN IF EXISTS "enteredAs",
  DROP COLUMN IF EXISTS "minutesPerUnit",
  DROP COLUMN IF EXISTS "ratePerUnit",
  DROP COLUMN IF EXISTS "timesheetServices";
