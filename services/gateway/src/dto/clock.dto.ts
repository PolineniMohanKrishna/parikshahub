import { z } from 'zod';

export const SetClockDtoSchema = z.object({
  isoTime: z.string().datetime(),
});

export const AdvanceClockDtoSchema = z.object({
  ms: z.number().int(),
});
