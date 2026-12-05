-- CreateTable
CREATE TABLE "ReadAdmitCard" (
    "qrToken" TEXT NOT NULL,
    "admitCardId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "invalidatedReason" TEXT,
    "centreId" TEXT NOT NULL,
    "centreName" TEXT NOT NULL,
    "district" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "shiftLabel" TEXT NOT NULL,
    "seatNumber" INTEGER NOT NULL,
    "isGroundFloor" BOOLEAN NOT NULL DEFAULT false,
    "hasScribe" BOOLEAN NOT NULL DEFAULT false,
    "issuedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReadAdmitCard_pkey" PRIMARY KEY ("qrToken")
);

-- CreateTable
CREATE TABLE "ReadResultRevision" (
    "id" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "normalisationVersion" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "publishAt" TIMESTAMP(3) NOT NULL,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReadResultRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReadMeritEntry" (
    "id" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "applicationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,
    "rawMarks" DOUBLE PRECISION NOT NULL,
    "normalisedMarks" DOUBLE PRECISION NOT NULL,
    "wrongCount" INTEGER NOT NULL DEFAULT 0,
    "dob" TEXT NOT NULL DEFAULT '2000-01-01',
    "previousMarks" DOUBLE PRECISION,
    "previousRank" INTEGER,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReadMeritEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReadEventLog" (
    "eventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "traceId" TEXT NOT NULL,
    "producer" TEXT NOT NULL,
    "aggregateId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReadEventLog_pkey" PRIMARY KEY ("eventId")
);

-- CreateTable
CREATE TABLE "ProcessedEvent" (
    "eventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProcessedEvent_pkey" PRIMARY KEY ("eventId")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReadAdmitCard_admitCardId_key" ON "ReadAdmitCard"("admitCardId");

-- CreateIndex
CREATE UNIQUE INDEX "ReadResultRevision_examId_revision_key" ON "ReadResultRevision"("examId", "revision");

-- CreateIndex
CREATE INDEX "ReadMeritEntry_examId_revision_rank_idx" ON "ReadMeritEntry"("examId", "revision", "rank");

-- CreateIndex
CREATE INDEX "ReadMeritEntry_userId_examId_idx" ON "ReadMeritEntry"("userId", "examId");

-- CreateIndex
CREATE UNIQUE INDEX "ReadMeritEntry_examId_revision_applicationId_key" ON "ReadMeritEntry"("examId", "revision", "applicationId");

-- CreateIndex
CREATE INDEX "ReadEventLog_traceId_idx" ON "ReadEventLog"("traceId");

-- CreateIndex
CREATE INDEX "ReadEventLog_aggregateId_occurredAt_idx" ON "ReadEventLog"("aggregateId", "occurredAt");
