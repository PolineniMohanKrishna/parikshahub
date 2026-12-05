import { z } from 'zod';

export const InitiatePaymentDtoSchema = z.object({
  purpose: z.enum(['EXAM_FEE', 'OBJECTION_FEE']).default('EXAM_FEE'),
  referenceId: z.string().min(1),
  applicationId: z.string().optional(),
  amount: z.number().int().positive().optional(),
});

export const PaymentCallbackDtoSchema = z.object({
  gatewayOrderId: z.string().min(1),
  gatewayPaymentId: z.string().min(1),
  status: z.enum(['PAID', 'FAILED']),
  idempotencyKey: z.string().optional(),
});

export type InitiatePaymentDto = z.infer<typeof InitiatePaymentDtoSchema>;
export type PaymentCallbackDto = z.infer<typeof PaymentCallbackDtoSchema>;
