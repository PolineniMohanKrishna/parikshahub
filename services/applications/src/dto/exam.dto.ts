import { z } from 'zod';

export const CreateExamDtoSchema = z.object({
  id: z.string().min(1).optional(),
  title: z.string().min(3),
  feeAmount: z.number().int().positive().default(500),
  scheduledPublishAt: z.string().datetime().optional(),
});

export type CreateExamDto = z.infer<typeof CreateExamDtoSchema>;
