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
});

export type CreateOrderDto = z.infer<typeof CreateOrderDtoSchema>;
export type PayOrderDto = z.infer<typeof PayOrderDtoSchema>;
export type UpdateFaultsDto = z.infer<typeof UpdateFaultsDtoSchema>;
