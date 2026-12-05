-- CreateTable
CREATE TABLE "ScoringCandidate" (
    "applicationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "examTitle" TEXT,
    "shiftId" TEXT,
    "centreId" TEXT,
    "seatNumber" INTEGER,
    "fullName" TEXT NOT NULL,
    "dob" TEXT NOT NULL DEFAULT '2000-01-01',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScoringCandidate_pkey" PRIMARY KEY ("applicationId")
);

-- CreateTable
CREATE TABLE "ScoringShift" (
    "id" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "day" INTEGER NOT NULL,
    "shiftOrder" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScoringShift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceRecord" (
    "id" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "centreId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "sequenceNo" INTEGER NOT NULL DEFAULT 1,
    "recordedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttendanceRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UploadBatch" (
    "id" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "hubId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "expectedCount" INTEGER NOT NULL,
    "receivedCount" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'IN_PROGRESS',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UploadBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnswerSheet" (
    "id" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "hubId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "batchItemHash" TEXT NOT NULL,
    "imageKey" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "rawResponses" JSONB NOT NULL,
    "manualResponses" JSONB,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "errorDetail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AnswerSheet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnswerKey" (
    "id" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "questions" JSONB NOT NULL,
    "notes" TEXT,
    "createdBy" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnswerKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NormalisationRun" (
    "id" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "shiftStats" JSONB NOT NULL,
    "reason" TEXT,
    "computedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NormalisationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScoreRecord" (
    "id" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sheetId" TEXT NOT NULL,
    "imageKey" TEXT NOT NULL,
    "keyVersion" INTEGER NOT NULL,
    "normalisationVersion" INTEGER NOT NULL,
    "correctCount" INTEGER NOT NULL,
    "wrongCount" INTEGER NOT NULL,
    "blankCount" INTEGER NOT NULL,
    "droppedCount" INTEGER NOT NULL,
    "rawMarks" DOUBLE PRECISION NOT NULL,
    "normalisedMarks" DOUBLE PRECISION NOT NULL,
    "excludedAbsent" BOOLEAN NOT NULL DEFAULT false,
    "provisionalMarks" DOUBLE PRECISION,
    "provisionalKeyVersion" INTEGER,
    "questionBreakdown" JSONB,
    "scoredAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScoreRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Objection" (
    "id" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "questionNo" INTEGER NOT NULL,
    "candidateId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "reasonText" TEXT NOT NULL,
    "feeAmount" INTEGER NOT NULL DEFAULT 100,
    "paymentId" TEXT,
    "paymentStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "status" TEXT NOT NULL DEFAULT 'PENDING_PAYMENT',
    "expertNote" TEXT,
    "resolvedBy" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Objection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResultRevision" (
    "id" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "normalisationVersion" INTEGER NOT NULL,
    "keySummary" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "publishAt" TIMESTAMP(3) NOT NULL,
    "publishedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResultRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MeritEntry" (
    "id" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "applicationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,
    "rawMarks" DOUBLE PRECISION NOT NULL,
    "normalisedMarks" DOUBLE PRECISION NOT NULL,
    "wrongCount" INTEGER NOT NULL,
    "dob" TEXT NOT NULL,
    "previousMarks" DOUBLE PRECISION,
    "previousRank" INTEGER,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MeritEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScoringAlert" (
    "id" TEXT NOT NULL,
    "examId" TEXT,
    "severity" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "metadata" JSONB NOT NULL,
    "acknowledged" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScoringAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OutboxEvent" (
    "id" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "traceId" TEXT NOT NULL,
    "producer" TEXT NOT NULL,
    "aggregateId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OutboxEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProcessedEvent" (
    "eventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProcessedEvent_pkey" PRIMARY KEY ("eventId")
);

-- CreateIndex
CREATE INDEX "ScoringCandidate_examId_userId_idx" ON "ScoringCandidate"("examId", "userId");

-- CreateIndex
CREATE INDEX "ScoringShift_examId_idx" ON "ScoringShift"("examId");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceRecord_applicationId_key" ON "AttendanceRecord"("applicationId");

-- CreateIndex
CREATE INDEX "AttendanceRecord_examId_centreId_idx" ON "AttendanceRecord"("examId", "centreId");

-- CreateIndex
CREATE UNIQUE INDEX "UploadBatch_batchId_key" ON "UploadBatch"("batchId");

-- CreateIndex
CREATE UNIQUE INDEX "AnswerSheet_batchItemHash_key" ON "AnswerSheet"("batchItemHash");

-- CreateIndex
CREATE INDEX "AnswerSheet_examId_status_idx" ON "AnswerSheet"("examId", "status");

-- CreateIndex
CREATE INDEX "AnswerSheet_examId_shiftId_idx" ON "AnswerSheet"("examId", "shiftId");

-- CreateIndex
CREATE UNIQUE INDEX "AnswerSheet_examId_applicationId_key" ON "AnswerSheet"("examId", "applicationId");

-- CreateIndex
CREATE INDEX "AnswerKey_examId_version_idx" ON "AnswerKey"("examId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "AnswerKey_examId_shiftId_version_key" ON "AnswerKey"("examId", "shiftId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "NormalisationRun_examId_version_key" ON "NormalisationRun"("examId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "ScoreRecord_applicationId_key" ON "ScoreRecord"("applicationId");

-- CreateIndex
CREATE UNIQUE INDEX "ScoreRecord_sheetId_key" ON "ScoreRecord"("sheetId");

-- CreateIndex
CREATE INDEX "ScoreRecord_examId_userId_idx" ON "ScoreRecord"("examId", "userId");

-- CreateIndex
CREATE INDEX "ScoreRecord_examId_shiftId_idx" ON "ScoreRecord"("examId", "shiftId");

-- CreateIndex
CREATE INDEX "Objection_examId_status_idx" ON "Objection"("examId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Objection_examId_shiftId_questionNo_candidateId_key" ON "Objection"("examId", "shiftId", "questionNo", "candidateId");

-- CreateIndex
CREATE UNIQUE INDEX "ResultRevision_examId_revision_key" ON "ResultRevision"("examId", "revision");

-- CreateIndex
CREATE INDEX "MeritEntry_examId_revision_rank_idx" ON "MeritEntry"("examId", "revision", "rank");

-- CreateIndex
CREATE INDEX "MeritEntry_userId_examId_idx" ON "MeritEntry"("userId", "examId");

-- CreateIndex
CREATE UNIQUE INDEX "MeritEntry_examId_revision_applicationId_key" ON "MeritEntry"("examId", "revision", "applicationId");

-- CreateIndex
CREATE INDEX "ScoringAlert_examId_acknowledged_idx" ON "ScoringAlert"("examId", "acknowledged");

-- CreateIndex
CREATE INDEX "OutboxEvent_publishedAt_createdAt_idx" ON "OutboxEvent"("publishedAt", "createdAt");

-- AddForeignKey
ALTER TABLE "ScoreRecord" ADD CONSTRAINT "ScoreRecord_sheetId_fkey" FOREIGN KEY ("sheetId") REFERENCES "AnswerSheet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeritEntry" ADD CONSTRAINT "MeritEntry_examId_revision_fkey" FOREIGN KEY ("examId", "revision") REFERENCES "ResultRevision"("examId", "revision") ON DELETE RESTRICT ON UPDATE CASCADE;
