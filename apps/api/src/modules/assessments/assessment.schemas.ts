import * as z from "zod";
export { courseIdParamsSchema } from "../courses/course.schemas.js";

export const assessmentIdParamsSchema = z.object({ id: z.uuid() }).strict();
const pagination = {
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};
export const assessmentListQuerySchema = z
  .object({
    ...pagination,
    status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).optional(),
  })
  .strict();
export const assessmentDetailQuerySchema = z.object(pagination).strict();
export const assessmentEditorQuerySchema = z.object({}).strict();
export const assessmentPreviewQuerySchema = assessmentEditorQuerySchema;
export const assessmentValidationQuerySchema = assessmentEditorQuerySchema;
export type AssessmentListQuery = z.infer<typeof assessmentListQuerySchema>;
export type AssessmentDetailQuery = z.infer<typeof assessmentDetailQuerySchema>;

const instant = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value))
  .nullable()
  .default(null);
export const createAssessmentSchema = z
  .object({
    scope: z.literal("UNIT"),
    levelId: z.uuid(),
    unitId: z.uuid(),
    title: z.string().trim().min(1).max(200),
    instructions: z.string().max(5000).default(""),
    retention: z.literal("HIGHEST").default("HIGHEST"),
    maxAttempts: z.literal(2).default(2),
    passMark: z
      .enum(["70", "70.00"])
      .default("70")
      .transform(() => "70.00"),
    solutionPolicy: z.enum(["NEVER", "AFTER_RELEASE"]).default("NEVER"),
    opensAt: instant,
    closesAt: instant,
    releaseAt: instant,
  })
  .strict()
  .superRefine(validateAssessmentDates);

export function validateAssessmentDates(
  data: {
    opensAt: Date | null;
    closesAt: Date | null;
    releaseAt: Date | null;
    solutionPolicy: string;
  },
  ctx: z.RefinementCtx,
) {
  if (data.opensAt && data.closesAt && data.opensAt >= data.closesAt) {
    ctx.addIssue({
      code: "custom",
      path: ["closesAt"],
      message: "El cierre debe ser posterior a la apertura.",
    });
  }
  if (data.solutionPolicy === "NEVER" && data.releaseAt !== null) {
    ctx.addIssue({
      code: "custom",
      path: ["releaseAt"],
      message: "NEVER no permite fecha de liberación.",
    });
  }
  if (
    data.solutionPolicy === "AFTER_RELEASE" &&
    (!data.closesAt || !data.releaseAt || data.releaseAt < data.closesAt)
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["releaseAt"],
      message: "La liberación requiere cierre y una fecha igual o posterior.",
    });
  }
}
export type CreateAssessmentInput = z.infer<typeof createAssessmentSchema>;
