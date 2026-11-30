import { z } from "zod";

export const publishAssessmentSchema = z
  .object({
    expectedRevision: z.number().int().min(1).max(2147483646),
  })
  .strict();

export type PublishAssessmentInput = z.infer<typeof publishAssessmentSchema>;
