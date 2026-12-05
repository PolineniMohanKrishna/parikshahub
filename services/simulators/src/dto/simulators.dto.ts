import { z } from 'zod';

export const CreateOrderDtoSchema = z.object({
  idempotencyKey: z.string().min(1),
  amount: z.number().positive(),
  purpose: z.string().default('EXAM_FEE'),
  referenceId: z.string().default(''),
  callbackUrl: z.string().url(),
});

export const PayOrderDtoSchema = z.object({
  timeoutOnCallback: z.boolean().optional(),
  duplicateCallbackCount: z.number().int().min(1).max(10).optional(),
  lateCallbackDelayMs: z.number().int().min(0).max(30000).optional(),
  callbackMismatchFail: z.boolean().optional(),
});

export const UpdateFaultsDtoSchema = z.object({
  payment: z
    .object({
      timeoutOnCallback: z.boolean().optional(),
      duplicateCallbackCount: z.number().int().min(1).max(10).optional(),
      lateCallbackDelayMs: z.number().int().min(0).max(30000).optional(),
      callbackMismatchFail: z.boolean().optional(),
    })
    .optional(),
  sms: z
    .object({
      rateLimitPerSec: z.number().int().min(1).max(5000).optional(),
      silentDropRate: z.number().min(0).max(1).optional(),
      dropRecipients: z.array(z.string()).optional(),
    })
    .optional(),
  whatsapp: z
    .object({
      receiptDelayMs: z.number().int().min(0).max(30000).optional(),
    })
    .optional(),
  departments: z
    .record(
      z.string(),
      z.object({
        down: z.boolean(),
        secret: z.string().optional(),
      })
    )
    .optional(),
});

export const SendSmsDtoSchema = z.object({
  recipient: z.string().min(1),
  body: z.string().min(1),
  referenceKey: z.string().min(1),
});

export const SendWhatsAppDtoSchema = z.object({
  recipient: z.string().min(1),
  body: z.string().min(1),
  referenceKey: z.string().min(1),
  receiptCallbackUrl: z.string().url().optional(),
});

export const HubUploadDtoSchema = z.object({
  examId: z.string().min(1),
  hubId: z.string().min(1).default('HUB-01'),
  batchId: z.string().min(1),
  entries: z
    .array(
      z.object({
        applicationId: z.string().min(1),
        shiftId: z.string().min(1),
        responses: z.array(z.string()).optional(),
      })
    )
    .min(1),
  resumeFromIndex: z.number().int().min(0).optional(),
  failAfterCount: z.number().int().min(1).optional(),
  duplicateUpload: z.boolean().optional(),
  unreadableIndices: z.array(z.number().int().min(0)).optional(),
  corruptIndices: z.array(z.number().int().min(0)).optional(),
});

export type CreateOrderDto = z.infer<typeof CreateOrderDtoSchema>;
export type PayOrderDto = z.infer<typeof PayOrderDtoSchema>;
export type UpdateFaultsDto = z.infer<typeof UpdateFaultsDtoSchema>;
export type HubUploadDto = z.infer<typeof HubUploadDtoSchema>;
