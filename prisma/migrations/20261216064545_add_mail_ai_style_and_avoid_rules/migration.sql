-- CreateTable
CREATE TABLE "MailStyleExample" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "mailId" TEXT,
    "mailType" TEXT NOT NULL,
    "audience" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MailStyleExample_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MailGenerationRule" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "mailId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MailGenerationRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MailStyleExample_companyId_mailType_createdAt_idx" ON "MailStyleExample"("companyId", "mailType", "createdAt");

-- CreateIndex
CREATE INDEX "MailStyleExample_companyId_audience_createdAt_idx" ON "MailStyleExample"("companyId", "audience", "createdAt");

-- CreateIndex
CREATE INDEX "MailGenerationRule_companyId_createdAt_idx" ON "MailGenerationRule"("companyId", "createdAt");

-- AddForeignKey
ALTER TABLE "MailStyleExample" ADD CONSTRAINT "MailStyleExample_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MailStyleExample" ADD CONSTRAINT "MailStyleExample_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MailGenerationRule" ADD CONSTRAINT "MailGenerationRule_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
