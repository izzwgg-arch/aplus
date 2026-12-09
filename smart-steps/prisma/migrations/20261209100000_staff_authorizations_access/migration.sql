-- Lets ONE staff member add and edit insurance authorizations for the clients
-- assigned to them, without changing their role. Off for everyone. Idempotent.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "authorizationsAccess" BOOLEAN NOT NULL DEFAULT false;
