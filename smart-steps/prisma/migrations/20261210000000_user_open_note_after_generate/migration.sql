-- Each person's own choice of what happens after "Generate BT Note": open the
-- new note right away (default, true) or stay on Sessions. Idempotent.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "openNoteAfterGenerate" BOOLEAN NOT NULL DEFAULT true;
