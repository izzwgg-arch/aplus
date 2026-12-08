-- Timesheet app link (2026-12-08).
-- Idempotent: ADD COLUMN IF NOT EXISTS only. Nullable columns; touches no data.
--
-- Client.timesheetClientId: the child's id in the Smart Steps ABA Management
--   platform (timesheets). NULL = match by name; 'NONE' = never link.
-- ClientAuthorization.timesheetServices: which timesheet services count toward
--   the authorization. NULL = automatic from the CPT code; 'NONE' = none;
--   otherwise a comma list (DirectCare,Supervision,ParentTraining,...).

ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "timesheetClientId" TEXT;
ALTER TABLE "ClientAuthorization" ADD COLUMN IF NOT EXISTS "timesheetServices" TEXT;
