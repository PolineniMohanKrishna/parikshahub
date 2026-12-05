import { z } from 'zod';
import { VALID_DISTRICT_CODES } from '@parikshahub/shared';

const DistrictCodeSchema = z
  .string()
  .refine((val) => VALID_DISTRICT_CODES.has(val), { message: 'Invalid district code' });

export const CreateApplicationDtoSchema = z
  .object({
    examId: z.string().min(1),
    districtPref1: DistrictCodeSchema,
    districtPref2: DistrictCodeSchema,
    districtPref3: DistrictCodeSchema,
    needsGroundFloor: z.boolean().default(false),
    needsScribe: z.boolean().default(false),
    feeWaiver: z.boolean().default(false),
    photoBase64: z.string().optional(),
  })
  .refine(
    (d) => new Set([d.districtPref1, d.districtPref2, d.districtPref3]).size === 3,
    { message: 'All three district preferences must be distinct' }
  );

export const UpdatePhotoDtoSchema = z.object({
  photoBase64: z.string().min(4),
});

export type CreateApplicationDto = z.infer<typeof CreateApplicationDtoSchema>;
export type UpdatePhotoDto = z.infer<typeof UpdatePhotoDtoSchema>;
