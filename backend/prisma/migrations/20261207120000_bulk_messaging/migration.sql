-- CreateEnum
CREATE TYPE "BulkMessageChannel" AS ENUM ('EMAIL', 'SMS');

-- CreateEnum
CREATE TYPE "BulkMessagePurpose" AS ENUM ('ANNOUNCEMENT', 'MARKETING');

-- CreateEnum
CREATE TYPE "BulkCampaignStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'VALIDATING', 'QUEUED', 'PROCESSING', 'PAUSED', 'COMPLETED', 'COMPLETED_WITH_ERRORS', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "BulkRecipientType" AS ENUM ('CREATOR', 'BUSINESS');

-- CreateEnum
CREATE TYPE "BulkRecipientStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'DELIVERED', 'BOUNCED', 'COMPLAINED', 'FAILED', 'EXCLUDED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SuppressionReason" AS ENUM ('BOUNCED', 'COMPLAINED', 'PROVIDER_SUPPRESSED', 'UNSUBSCRIBED', 'MANUAL');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "marketingEmailsEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "marketingSmsEnabled" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "refund_requests" ADD COLUMN     "latencyMs" INTEGER;

-- CreateTable
CREATE TABLE "bulk_campaigns" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "channel" "BulkMessageChannel" NOT NULL,
    "purpose" "BulkMessagePurpose" NOT NULL DEFAULT 'ANNOUNCEMENT',
    "subject" TEXT,
    "content" TEXT NOT NULL,
    "audienceFilters" JSONB NOT NULL,
    "audienceTypes" "BulkRecipientType"[],
    "status" "BulkCampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "smsEncoding" TEXT,
    "smsSegments" INTEGER,
    "totalSelected" INTEGER NOT NULL DEFAULT 0,
    "totalRecipients" INTEGER NOT NULL DEFAULT 0,
    "excludedCount" INTEGER NOT NULL DEFAULT 0,
    "sentCount" INTEGER NOT NULL DEFAULT 0,
    "deliveredCount" INTEGER NOT NULL DEFAULT 0,
    "bouncedCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "pendingCount" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "confirmedAt" TIMESTAMP(3),
    "scheduledAt" TIMESTAMP(3),
    "preparedAt" TIMESTAMP(3),
    "pausedAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),

    CONSTRAINT "bulk_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bulk_campaign_recipients" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "userId" TEXT,
    "recipientType" "BulkRecipientType" NOT NULL,
    "name" TEXT,
    "destination" TEXT,
    "status" "BulkRecipientStatus" NOT NULL DEFAULT 'PENDING',
    "provider" TEXT,
    "providerMessageId" TEXT,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "lockedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "failedAt" TIMESTAMP(3),
    "latencyMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bulk_campaign_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "communication_suppressions" (
    "id" TEXT NOT NULL,
    "channel" "BulkMessageChannel" NOT NULL,
    "destination" TEXT NOT NULL,
    "reason" "SuppressionReason" NOT NULL,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "communication_suppressions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "bulk_campaigns_idempotencyKey_key" ON "bulk_campaigns"("idempotencyKey");

-- CreateIndex
CREATE INDEX "bulk_campaigns_status_idx" ON "bulk_campaigns"("status");

-- CreateIndex
CREATE INDEX "bulk_campaigns_status_scheduledAt_idx" ON "bulk_campaigns"("status", "scheduledAt");

-- CreateIndex
CREATE INDEX "bulk_campaigns_createdAt_idx" ON "bulk_campaigns"("createdAt" DESC);

-- CreateIndex
CREATE INDEX "bulk_campaign_recipients_campaignId_status_idx" ON "bulk_campaign_recipients"("campaignId", "status");

-- CreateIndex
CREATE INDEX "bulk_campaign_recipients_userId_idx" ON "bulk_campaign_recipients"("userId");

-- CreateIndex
CREATE INDEX "bulk_campaign_recipients_providerMessageId_idx" ON "bulk_campaign_recipients"("providerMessageId");

-- CreateIndex
CREATE INDEX "bulk_campaign_recipients_status_idx" ON "bulk_campaign_recipients"("status");

-- CreateIndex
CREATE INDEX "bulk_campaign_recipients_sentAt_idx" ON "bulk_campaign_recipients"("sentAt");

-- CreateIndex
CREATE UNIQUE INDEX "bulk_campaign_recipients_campaignId_userId_key" ON "bulk_campaign_recipients"("campaignId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "bulk_campaign_recipients_campaignId_destination_key" ON "bulk_campaign_recipients"("campaignId", "destination");

-- CreateIndex
CREATE UNIQUE INDEX "communication_suppressions_channel_destination_key" ON "communication_suppressions"("channel", "destination");

-- AddForeignKey
ALTER TABLE "bulk_campaigns" ADD CONSTRAINT "bulk_campaigns_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bulk_campaign_recipients" ADD CONSTRAINT "bulk_campaign_recipients_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "bulk_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bulk_campaign_recipients" ADD CONSTRAINT "bulk_campaign_recipients_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

