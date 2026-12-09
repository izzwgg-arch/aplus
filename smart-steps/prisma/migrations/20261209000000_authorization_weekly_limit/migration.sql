-- Weekly limit per authorized code ("32 hours per week" in an insurance letter).
-- NULL = the insurer gave only a total for the period. Idempotent.
ALTER TABLE "ClientAuthorizationCode" ADD COLUMN IF NOT EXISTS "weeklyHours" DOUBLE PRECISION;
