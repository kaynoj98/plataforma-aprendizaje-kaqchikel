import { z } from "zod";
import { publishAssessmentSchema } from "./assessment.publish-schema.js";
import { assessmentValidationQuerySchema } from "./assessment.schemas.js";

// Keep the same optimistic revision bounds and empty query contract as C3.

export const archiveAssessmentSchema = publishAssessmentSchema
  .extend({
    reason: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .refine(
        (value) => !value.includes("\u0000") && !/[\uD800-\uDFFF]/u.test(value),
        "Texto no válido para PostgreSQL.",
      ),
  })
  .strict();

export const archiveAssessmentQuerySchema = assessmentValidationQuerySchema;
export type ArchiveAssessmentInput = z.infer<typeof archiveAssessmentSchema>;
