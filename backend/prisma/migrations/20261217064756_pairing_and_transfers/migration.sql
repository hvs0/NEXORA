-- CreateEnum
CREATE TYPE "ClientPlatform" AS ENUM ('ANDROID', 'WINDOWS');

-- CreateEnum
CREATE TYPE "TransferStatus" AS ENUM ('QUEUED', 'CONNECTING', 'TRANSFERRING', 'VERIFYING', 'COMPLETED', 'PAUSED', 'CANCELLED', 'FAILED', 'INTERRUPTED');

-- CreateEnum
CREATE TYPE "FileTransferStatus" AS ENUM ('PENDING', 'TRANSFERRING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "pairing_tokens" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" VARCHAR(64) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pairing_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "paired_clients" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "platform" "ClientPlatform" NOT NULL,
    "lastSeenAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "paired_clients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_credentials" (
    "id" UUID NOT NULL,
    "clientId" UUID NOT NULL,
    "secretHash" VARCHAR(64) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transfer_sessions" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "senderId" UUID NOT NULL,
    "receiverId" UUID NOT NULL,
    "status" "TransferStatus" NOT NULL DEFAULT 'QUEUED',
    "failureReason" VARCHAR(255),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "transfer_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transfer_files" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "index" INTEGER NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "mimeType" VARCHAR(127) NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "bytesReceived" BIGINT NOT NULL DEFAULT 0,
    "status" "FileTransferStatus" NOT NULL DEFAULT 'PENDING',
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transfer_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pairing_tokens_tokenHash_key" ON "pairing_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "pairing_tokens_userId_idx" ON "pairing_tokens"("userId");

-- CreateIndex
CREATE INDEX "paired_clients_userId_idx" ON "paired_clients"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "client_credentials_secretHash_key" ON "client_credentials"("secretHash");

-- CreateIndex
CREATE INDEX "client_credentials_clientId_idx" ON "client_credentials"("clientId");

-- CreateIndex
CREATE INDEX "transfer_sessions_userId_createdAt_idx" ON "transfer_sessions"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "transfer_sessions_senderId_idx" ON "transfer_sessions"("senderId");

-- CreateIndex
CREATE INDEX "transfer_sessions_receiverId_idx" ON "transfer_sessions"("receiverId");

-- CreateIndex
CREATE UNIQUE INDEX "transfer_files_sessionId_index_key" ON "transfer_files"("sessionId", "index");

-- AddForeignKey
ALTER TABLE "pairing_tokens" ADD CONSTRAINT "pairing_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "paired_clients" ADD CONSTRAINT "paired_clients_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_credentials" ADD CONSTRAINT "client_credentials_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "paired_clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer_sessions" ADD CONSTRAINT "transfer_sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer_sessions" ADD CONSTRAINT "transfer_sessions_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "paired_clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer_sessions" ADD CONSTRAINT "transfer_sessions_receiverId_fkey" FOREIGN KEY ("receiverId") REFERENCES "paired_clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer_files" ADD CONSTRAINT "transfer_files_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "transfer_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
