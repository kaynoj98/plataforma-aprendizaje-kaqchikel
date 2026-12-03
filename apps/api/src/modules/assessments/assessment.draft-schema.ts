import { z } from "zod";
import { validateAssessmentDates } from "./assessment.schemas.js";

const uuid = z.uuid().transform((value) => value.toLowerCase());
const text = (max: number) =>
  z
    .string()
    .max(max)
    .refine(
      (value) => !value.includes("\u0000") && !/[\uD800-\uDFFF]/u.test(value),
      "Texto no válido para PostgreSQL.",
    );

const position = z.number().int().min(0).max(2147483647);
const option = z.object({ id: uuid, position, label: text(500) }).strict();
const question = z
  .object({
    id: uuid,
    type: z.literal("MULTIPLE_CHOICE"),
    position,
    prompt: text(2000),
    feedback: text(2000),
    weight: z
      .string()
      .regex(/^(?:0|[1-9][0-9]{0,4})(?:\.[0-9]{1,4})?$/)
      .refine((value) => /[1-9]/.test(value), "El peso debe ser positivo."),
    options: z.array(option).max(10),
    rubric: z.object({ correctOptionKey: uuid.optional() }).strict(),
  })
  .strict();

// Reuse B1 policy/date refinements without changing its contract.
// Full replacement: require all configuration fields so omission cannot silently reset dates.
export const editDraftSchema = z
  .object({
    expectedRevision: z.number().int().min(1).max(2147483646),
    title: text(200).refine(
      (value) => value.trim().length > 0,
      "El título es obligatorio.",
    ),
    instructions: text(5000),
    passMark: z.enum(["70", "70.00"]),
    maxAttempts: z.literal(2),
    solutionPolicy: z.enum(["NEVER", "AFTER_RELEASE"]),
    opensAt: z.iso.datetime({ offset: true }).nullable(),
    closesAt: z.iso.datetime({ offset: true }).nullable(),
    releaseAt: z.iso.datetime({ offset: true }).nullable(),
    questions: z.array(question).max(50),
  })
  .strict()
  .superRefine((data, ctx) => {
    validateAssessmentDates(
      {
        solutionPolicy: data.solutionPolicy,
        opensAt: data.opensAt === null ? null : new Date(data.opensAt),
        closesAt: data.closesAt === null ? null : new Date(data.closesAt),
        releaseAt: data.releaseAt === null ? null : new Date(data.releaseAt),
      },
      ctx,
    );
    const ids = new Set<string>();
    const positions = new Set<number>();
    for (const [index, item] of data.questions.entries()) {
      const issue = (message: string) =>
        ctx.addIssue({ code: "custom", path: ["questions", index], message });
      if (ids.has(item.id) || positions.has(item.position))
        issue("Identificador o posición de pregunta duplicado.");
      ids.add(item.id);
      positions.add(item.position);
      const optionPositions = new Set<number>();
      for (const value of item.options) {
        if (ids.has(value.id) || optionPositions.has(value.position))
          issue("Identificador o posición de opción duplicado.");
        ids.add(value.id);
        optionPositions.add(value.position);
      }
      if (
        item.rubric.correctOptionKey &&
        !item.options.some((value) => value.id === item.rubric.correctOptionKey)
      ) {
        issue("La opción correcta debe pertenecer a la pregunta.");
      }
    }
  })
  .transform((data) => ({
    ...data,
    passMark: "70.00",
    opensAt: data.opensAt === null ? null : new Date(data.opensAt),
    closesAt: data.closesAt === null ? null : new Date(data.closesAt),
    releaseAt: data.releaseAt === null ? null : new Date(data.releaseAt),
  }));
export type EditDraftInput = z.infer<typeof editDraftSchema>;
