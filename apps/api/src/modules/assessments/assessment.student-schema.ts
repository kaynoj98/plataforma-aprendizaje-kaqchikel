import * as z from "zod";

export const studentCourseParamsSchema = z
  .object({
    courseId: z.uuid(),
  })
  .strict();

export const studentAssessmentParamsSchema = z
  .object({
    id: z.uuid(),
  })
  .strict();

const positiveInteger = (max: number) =>
  z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.number().int().min(1).max(max));

export const studentAssessmentListQuerySchema = z
  .object({
    page: positiveInteger(1_000_000).default(1),
    pageSize: positiveInteger(100).default(20),
  })
  .strict();

export const studentAssessmentDetailQuerySchema = z.object({}).strict();

export type StudentAssessmentListQuery = z.infer<
  typeof studentAssessmentListQuerySchema
>;
