-- AlterTable
ALTER TABLE "CompanySettings" ADD COLUMN     "companyFooterAddress" TEXT,
ADD COLUMN     "dailySendCap" INTEGER NOT NULL DEFAULT 5000,
ADD COLUMN     "testModeEmail" TEXT,
ADD COLUMN     "testModeEnabled" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Mail" ADD COLUMN     "notSentReason" TEXT,
ADD COLUMN     "queuedAt" TIMESTAMP(3),
ADD COLUMN     "sentAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Recipient" ADD COLUMN     "bouncedAt" TIMESTAMP(3),
ADD COLUMN     "clickedAt" TIMESTAMP(3),
ADD COLUMN     "complainedAt" TIMESTAMP(3),
ADD COLUMN     "deliveredAt" TIMESTAMP(3),
ADD COLUMN     "notSentReason" TEXT,
ADD COLUMN     "openedAt" TIMESTAMP(3),
ADD COLUMN     "resendMessageId" TEXT;

-- CreateIndex
CREATE INDEX "Recipient_resendMessageId_idx" ON "Recipient"("resendMessageId");
