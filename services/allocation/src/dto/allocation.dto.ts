import { z } from 'zod';
import { VALID_DISTRICT_CODES } from '@parikshahub/shared';

export const CreateCentreDtoSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().min(2),
  district: z.string().refine((v) => VALID_DISTRICT_CODES.has(v), 'Invalid district code'),
  totalCapacity: z.number().int().min(10).max(5000),
  groundFloorCapacity: z.number().int().min(0).max(5000),
}).refine((d) => d.groundFloorCapacity <= d.totalCapacity, {
  message: 'groundFloorCapacity cannot exceed totalCapacity',
});

export const CreateShiftDtoSchema = z.object({
  id: z.string().min(1).optional(),
  examId: z.string().min(1),
  label: z.string().min(2),
  day: z.number().int().min(1).max(10),
  shiftOrder: z.number().int().min(1).max(5),
});

export const RunAllocationDtoSchema = z.object({
  examId: z.string().min(1),
  resetExisting: z.boolean().default(false),
});

export const IngestCandidateDtoSchema = z.object({
  applicationId: z.string().min(1),
  userId: z.string().min(1),
  examId: z.string().min(1),
  fullName: z.string().min(1),
  districtPref1: z.string().min(1),
  districtPref2: z.string().min(1),
  districtPref3: z.string().min(1),
  needsGroundFloor: z.boolean().default(false),
  needsScribe: z.boolean().default(false),
  photoKey: z.string().min(1),
  appliedAt: z.string().datetime(),
});

export type CreateCentreDto = z.infer<typeof CreateCentreDtoSchema>;
export type CreateShiftDto = z.infer<typeof CreateShiftDtoSchema>;
export type RunAllocationDto = z.infer<typeof RunAllocationDtoSchema>;
export type IngestCandidateDto = z.infer<typeof IngestCandidateDtoSchema>;
