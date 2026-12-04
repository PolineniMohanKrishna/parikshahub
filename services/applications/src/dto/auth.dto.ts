import { z } from 'zod';

export const RegisterDtoSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  fullName: z.string().min(2),
  phone: z.string().min(8),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  role: z.enum(['CANDIDATE', 'ADMIN', 'SUBJECT_EXPERT', 'REVIEWER', 'DEPARTMENT', 'HUB']).optional(),
  departmentId: z.string().optional(),
  hubId: z.string().optional(),
});

export const LoginDtoSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export type RegisterDto = z.infer<typeof RegisterDtoSchema>;
export type LoginDto = z.infer<typeof LoginDtoSchema>;
