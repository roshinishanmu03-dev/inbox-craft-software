-- CreateEnum
CREATE TYPE "CompanyPlan" AS ENUM ('STARTER', 'GROWTH', 'ENTERPRISE');

-- AlterTable
ALTER TABLE "ChangeRequest" ADD COLUMN     "requesterRepliedAt" TIMESTAMP(3),
ADD COLUMN     "requesterReply" TEXT,
ADD COLUMN     "rootQuestion" TEXT,
ADD COLUMN     "seenByRequester" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "updatedByRootAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "maxUsers" INTEGER NOT NULL DEFAULT 25,
ADD COLUMN     "monthlyEmailLimit" INTEGER NOT NULL DEFAULT 10000,
ADD COLUMN     "plan" "CompanyPlan" NOT NULL DEFAULT 'STARTER';

-- CreateIndex
CREATE INDEX "ChangeRequest_status_createdAt_idx" ON "ChangeRequest"("status", "createdAt");
