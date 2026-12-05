-- CreateEnum
CREATE TYPE "AdmitCardStatus" AS ENUM ('QUEUED', 'GENERATING', 'ISSUED', 'INVALIDATED');

-- AlterEnum
ALTER TYPE "ApplicationStatus" ADD VALUE 'ALLOCATED';

-- CreateTable
CREATE TABLE "AdmitCard" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "qrToken" TEXT NOT NULL,
    "centreId" TEXT NOT NULL,
    "centreName" TEXT NOT NULL,
    "district" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "shiftLabel" TEXT NOT NULL,
    "seatNumber" INTEGER NOT NULL,
    "isGroundFloor" BOOLEAN NOT NULL DEFAULT false,
    "hasScribe" BOOLEAN NOT NULL DEFAULT false,
    "photoKey" TEXT NOT NULL,
    "pdfKey" TEXT,
    "status" "AdmitCardStatus" NOT NULL DEFAULT 'QUEUED',
    "invalidatedReason" TEXT,
    "issuedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdmitCard_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AdmitCard_qrToken_key" ON "AdmitCard"("qrToken");

-- CreateIndex
CREATE INDEX "AdmitCard_userId_examId_idx" ON "AdmitCard"("userId", "examId");

-- CreateIndex
CREATE UNIQUE INDEX "AdmitCard_applicationId_version_key" ON "AdmitCard"("applicationId", "version");

-- AddForeignKey
ALTER TABLE "AdmitCard" ADD CONSTRAINT "AdmitCard_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
