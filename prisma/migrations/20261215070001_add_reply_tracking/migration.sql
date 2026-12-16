-- AlterTable
ALTER TABLE "Mail" ADD COLUMN "replyToAddress" TEXT;

-- AlterTable
ALTER TABLE "Recipient" ADD COLUMN "hasReplied" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "isImportant" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "lastRepliedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "MailReply" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "mailId" TEXT NOT NULL,
    "recipientId" TEXT,
    "senderEmail" TEXT NOT NULL,
    "senderName" TEXT,
    "toAddress" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "externalMessageId" TEXT,
    "classification" "ReplyOutcome" NOT NULL DEFAULT 'NEEDS_FOLLOW_UP',
    "aiClassification" "ReplyOutcome",
    "classificationReason" TEXT NOT NULL,
    "classificationSource" TEXT NOT NULL DEFAULT 'anthropic',
    "isAngry" BOOLEAN NOT NULL DEFAULT false,
    "overriddenById" TEXT,
    "overriddenAt" TIMESTAMP(3),
    "overrideReason" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MailReply_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ManagerAlert" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "mailId" TEXT NOT NULL,
    "replyId" TEXT,
    "recipientId" TEXT,
    "alertType" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "isRead" BOOLEAN NOT NULL DEFAULT false,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ManagerAlert_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MailReply_externalMessageId_key" ON "MailReply"("externalMessageId");

-- CreateIndex
CREATE INDEX "MailReply_companyId_createdAt_idx" ON "MailReply"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "MailReply_mailId_receivedAt_idx" ON "MailReply"("mailId", "receivedAt");

-- CreateIndex
CREATE INDEX "MailReply_recipientId_idx" ON "MailReply"("recipientId");

-- CreateIndex
CREATE INDEX "ManagerAlert_companyId_createdAt_idx" ON "ManagerAlert"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "ManagerAlert_companyId_isRead_idx" ON "ManagerAlert"("companyId", "isRead");

-- CreateIndex
CREATE UNIQUE INDEX "Mail_replyToAddress_key" ON "Mail"("replyToAddress");

-- CreateIndex
CREATE INDEX "Recipient_companyId_email_idx" ON "Recipient"("companyId", "email");

-- AddForeignKey
ALTER TABLE "MailReply" ADD CONSTRAINT "MailReply_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MailReply" ADD CONSTRAINT "MailReply_mailId_fkey" FOREIGN KEY ("mailId") REFERENCES "Mail"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MailReply" ADD CONSTRAINT "MailReply_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "Recipient"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MailReply" ADD CONSTRAINT "MailReply_overriddenById_fkey" FOREIGN KEY ("overriddenById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManagerAlert" ADD CONSTRAINT "ManagerAlert_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManagerAlert" ADD CONSTRAINT "ManagerAlert_mailId_fkey" FOREIGN KEY ("mailId") REFERENCES "Mail"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManagerAlert" ADD CONSTRAINT "ManagerAlert_replyId_fkey" FOREIGN KEY ("replyId") REFERENCES "MailReply"("id") ON DELETE SET NULL ON UPDATE CASCADE;
