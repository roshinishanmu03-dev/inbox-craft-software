-- AlterTable
ALTER TABLE "LeaveRequest" ADD COLUMN     "decisionNote" TEXT,
ADD COLUMN     "mailId" TEXT;

-- AlterTable
ALTER TABLE "Mail" ADD COLUMN     "contactName" TEXT,
ADD COLUMN     "keyPoints" TEXT,
ADD COLUMN     "purpose" TEXT,
ADD COLUMN     "recipientCompany" TEXT,
ADD COLUMN     "tone" TEXT;

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_mailId_fkey" FOREIGN KEY ("mailId") REFERENCES "Mail"("id") ON DELETE SET NULL ON UPDATE CASCADE;
