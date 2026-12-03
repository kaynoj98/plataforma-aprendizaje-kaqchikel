import * as z from "zod";

// D2.1: canonicalizar solo después de validar; sin trim, coerción ni UUID generado.
const uuid = z.uuid().transform((value) => value.toLowerCase());

export const attemptAssessmentParamsSchema = z.object({ id: uuid }).strict();
export const attemptIdParamsSchema = z.object({ id: uuid }).strict();
export const attemptQuerySchema = z.object({}).strict();
export const startAttemptBodySchema = z.object({ requestId: uuid }).strict();
export const attemptReadBodySchema = z.object({}).strict().optional();

// JSON histórico privado: optionKey es un UUID interno, nunca la clave pública cN.
// La pertenencia a la pregunta/versión se comprobará en una etapa posterior.
export const storedMultipleChoiceResponseSchema = z
  .object({ optionKey: uuid })
  .strict();

export type StartAttemptInput = z.infer<typeof startAttemptBodySchema>;
export type AttemptIdParams = z.infer<typeof attemptIdParamsSchema>;
