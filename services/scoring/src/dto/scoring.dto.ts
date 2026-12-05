import { z } from 'zod';

export const SyncExamMetaSchema = z.object({
  applicationId: z.string().min(1),
  userId: z.string().min(1),
  examId: z.string().min(1),
  examTitle: z.string().optional(),
  shiftId: z.string().optional(),
  centreId: z.string().optional(),
  seatNumber: z.number().int().optional(),
  fullName: z.string().min(1),
  dob: z.string().default('2000-01-01'),
});

export const SheetBatchItemSchema = z.object({
  applicationId: z.string().min(1),
  shiftId: z.string().min(1),
  responses: z.array(z.string()).default([]),
  imageBase64: z.string().min(1),
  unreadable: z.boolean().default(false),
  corrupt: z.boolean().default(false),
});

export const IngestBatchDtoSchema = z.object({
  examId: z.string().min(1),
  hubId: z.string().min(1),
  batchId: z.string().min(1),
  expectedCount: z.number().int().positive(),
  items: z.array(SheetBatchItemSchema).min(1),
  isFinalChunk: z.boolean().default(true),
});

export const AttendanceEntrySchema = z.object({
  applicationId: z.string().min(1),
  centreId: z.string().min(1),
  shiftId: z.string().min(1),
  status: z.enum(['PRESENT', 'ABSENT']),
  sequenceNo: z.number().int().min(1).default(1),
  recordedAt: z.string().optional(),
});

export const RecordAttendanceDtoSchema = z.object({
  examId: z.string().min(1),
  records: z.array(AttendanceEntrySchema).min(1),
});

export const ReviewSheetDtoSchema = z.object({
  responses: z.array(z.string()).length(150),
});

export const AnswerKeyQuestionSchema = z.object({
  q: z.number().int().min(1).max(150),
  correctOptions: z.array(z.enum(['A', 'B', 'C', 'D'])).min(1),
  dropped: z.boolean().default(false),
});

export const PublishAnswerKeyDtoSchema = z.object({
  examId: z.string().min(1),
  kind: z.enum(['PROVISIONAL', 'FINAL']),
  shiftIds: z.array(z.string().min(1)).optional(),
  notes: z.string().optional(),
  // Optional explicit per-shift keys, or default questions applied across shifts
  questions: z.array(AnswerKeyQuestionSchema).optional(),
  shiftOverrides: z
    .record(
      z.string(),
      z.object({
        questions: z.array(AnswerKeyQuestionSchema),
      })
    )
    .optional(),
  // Convenience partial edits applied on top of latest key version for Scenario 10
  questionUpdates: z
    .array(
      z.object({
        shiftId: z.string().optional(),
        q: z.number().int().min(1).max(150),
        correctOptions: z.array(z.enum(['A', 'B', 'C', 'D'])).min(1),
        dropped: z.boolean().default(false),
      })
    )
    .optional(),
});

export const ScoreExamDtoSchema = z.object({
  examId: z.string().min(1),
  faultyShiftId: z.string().optional(),
  faultyOffset: z.number().optional(),
});

export const PublishResultDtoSchema = z.object({
  examId: z.string().min(1),
  publishAt: z.string().optional(), // ISO timestamp (uses clock if omitted)
  reason: z.string().min(2).default('Final Result Publication'),
  allowPendingReviewOverride: z.boolean().default(false),
  faultyShiftId: z.string().optional(),
  faultyOffset: z.number().optional(),
});

export const CorrectResultDtoSchema = z.object({
  examId: z.string().min(1),
  reason: z.string().min(3),
  publishAt: z.string().optional(),
});

export const FileObjectionDtoSchema = z.object({
  examId: z.string().min(1),
  shiftId: z.string().min(1),
  applicationId: z.string().min(1),
  questionNo: z.number().int().min(1).max(150),
  reasonText: z.string().min(4),
  skipPaymentForTest: z.boolean().optional(),
});

export const ResolveObjectionDtoSchema = z.object({
  decision: z.enum(['UPHELD', 'REJECTED']),
  expertNote: z.string().min(3),
});

export type IngestBatchDto = z.infer<typeof IngestBatchDtoSchema>;
export type RecordAttendanceDto = z.infer<typeof RecordAttendanceDtoSchema>;
export type ReviewSheetDto = z.infer<typeof ReviewSheetDtoSchema>;
export type PublishAnswerKeyDto = z.infer<typeof PublishAnswerKeyDtoSchema>;
export type ScoreExamDto = z.infer<typeof ScoreExamDtoSchema>;
export type PublishResultDto = z.infer<typeof PublishResultDtoSchema>;
export type CorrectResultDto = z.infer<typeof CorrectResultDtoSchema>;
export type FileObjectionDto = z.infer<typeof FileObjectionDtoSchema>;
export type ResolveObjectionDto = z.infer<typeof ResolveObjectionDtoSchema>;
