-- Authorization requests by email (2026-12-31). Idempotent; adds six tables and
-- one switch on User. Touches no existing data.

-- AlterTable
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "authorizationRequestsAccess" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE IF NOT EXISTS "AuthMailSettings" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "address" TEXT,
    "senderName" TEXT,
    "passwordEnc" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "baaConfirmedAt" TIMESTAMP(3),
    "baaConfirmedById" TEXT,
    "mailbox" TEXT,
    "uidValidity" TEXT,
    "lastUid" INTEGER NOT NULL DEFAULT 0,
    "lastSyncAt" TIMESTAMP(3),
    "lastSyncError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AuthMailSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "AuthInsurer" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AuthInsurer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "AuthRequest" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "insurerId" TEXT,
    "insurerName" TEXT NOT NULL,
    "insurerEmail" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "AuthRequestMessage" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "sendKey" TEXT,
    "messageId" TEXT,
    "fromAddress" TEXT NOT NULL,
    "toAddress" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "knownSender" BOOLEAN NOT NULL DEFAULT true,
    "uid" INTEGER,
    "uidValidity" TEXT,
    "sentById" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "seenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthRequestMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "AuthRequestFile" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "part" TEXT,

    CONSTRAINT "AuthRequestFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "AuthMailReview" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "uid" INTEGER NOT NULL,
    "uidValidity" TEXT NOT NULL,
    "fromAddress" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthMailReview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "AuthRequest_token_key" ON "AuthRequest"("token");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AuthRequest_clientId_idx" ON "AuthRequest"("clientId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "AuthRequestMessage_sendKey_key" ON "AuthRequestMessage"("sendKey");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AuthRequestMessage_messageId_idx" ON "AuthRequestMessage"("messageId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "AuthRequestMessage_requestId_messageId_key" ON "AuthRequestMessage"("requestId", "messageId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AuthRequestFile_messageId_idx" ON "AuthRequestFile"("messageId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "AuthMailReview_messageId_key" ON "AuthMailReview"("messageId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AuthMailReview_status_idx" ON "AuthMailReview"("status");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AuthRequest_clientId_fkey') THEN
    ALTER TABLE "AuthRequest" ADD CONSTRAINT "AuthRequest_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AuthRequest_insurerId_fkey') THEN
    ALTER TABLE "AuthRequest" ADD CONSTRAINT "AuthRequest_insurerId_fkey" FOREIGN KEY ("insurerId") REFERENCES "AuthInsurer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AuthRequestMessage_requestId_fkey') THEN
    ALTER TABLE "AuthRequestMessage" ADD CONSTRAINT "AuthRequestMessage_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "AuthRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AuthRequestFile_messageId_fkey') THEN
    ALTER TABLE "AuthRequestFile" ADD CONSTRAINT "AuthRequestFile_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "AuthRequestMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

