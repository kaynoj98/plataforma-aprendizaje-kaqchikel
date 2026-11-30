import { z } from "zod";

export const createAssessmentVersionSchema = z
  .object({
    expectedRevision: z.number().int().min(1).max(2147483646),
  })
  .strict();

export type CreateAssessmentVersionInput = z.infer<
  typeof createAssessmentVersionSchema
>;

export const createAssessmentVersionQuerySchema = z.object({}).strict();
