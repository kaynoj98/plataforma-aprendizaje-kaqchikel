import { randomUUID } from "node:crypto";
import { editDraftSchema } from "../../src/modules/assessments/assessment.draft-schema.js";

const question = (position: number) => {
  const id = randomUUID(), a = randomUUID(), b = randomUUID();
  return { id, type: "MULTIPLE_CHOICE" as const, position, prompt: "Ä tz’ ch’ q’", feedback: "ë ï ö ü",
    weight: "1.2345", options: [{ id: a, position: 0, label: "A" }, { id: b, position: 1, label: "B" }],
    rubric: { correctOptionKey: a } };
};
export const config = { title: "B3", instructions: "", passMark: "70.00", maxAttempts: 2,
  solutionPolicy: "NEVER", opensAt: null, closesAt: null, releaseAt: null };
export function makeFixtures() {
  const planned = [question(0), question(1), question(0), question(1), question(0)];
  const reduced = { ...planned[2]!, options: planned[2]!.options.slice(0, 1) };
  return { planned, bodies: {
    initial: { ...config, expectedRevision: 1, questions: planned.slice(0, 2) },
    replacement: { ...config, expectedRevision: 2, questions: [planned[2]!, planned[3]!] },
    removal: { ...config, expectedRevision: 3, questions: [reduced] },
    incomplete: { ...config, expectedRevision: 4, questions: [] },
    restored: { ...config, expectedRevision: 5, questions: [reduced] },
    raceA: { ...config, title: "Race A", expectedRevision: 6, questions: [planned[3]!] },
    raceB: { ...config, title: "Race B", expectedRevision: 6, questions: [planned[4]!] },
  } };
}
export type Fixtures = ReturnType<typeof makeFixtures>;
export type Body = Fixtures["bodies"]["initial"];
export function validateFixtures(fixtures: Fixtures) {
  for (const [scenario, body] of Object.entries(fixtures.bodies)) {
    if (!editDraftSchema.safeParse(body).success) throw new Error("INVALID_FIXTURE_" + scenario);
  }
}
