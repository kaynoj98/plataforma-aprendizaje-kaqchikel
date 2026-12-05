"use client";

import { useState, useRef, type FormEvent } from "react";
import Link from "next/link";
import {
  Save,
  Info,
  GraduationCap,
  Settings,
  CalendarDays,
  FileText,
  AlertCircle,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AssessmentSolutionPolicy } from "@/lib/admin-assessments-client";
import { validateAssessmentForm } from "@/lib/assessment-create-validation";
import { createAdminAssessment } from "@/lib/admin-assessments-client";

// ==========================================
// PROPIEDADES
// ==========================================

type UnitOption = {
  id: string;
  title: string;
};

type LevelOption = {
  id: string;
  title: string;
  units: UnitOption[];
};

type AssessmentCreateFormProps = {
  courseId: string;
  levels: LevelOption[];
  backHref: string;
};

// ==========================================
// ESTILOS COMPARTIDOS
// ==========================================

const inputClass =
  "w-full rounded-md border border-input bg-background " +
  "px-3 py-2 text-sm outline-none transition-colors " +
  "focus-visible:ring-2 focus-visible:ring-ring " +
  "disabled:cursor-not-allowed disabled:opacity-50";

const sectionClass = "space-y-5 rounded-xl border bg-card p-5 sm:p-6";

const labelClass = "text-sm font-medium";

// ==========================================
// FORMULARIO
// ==========================================

export function AssessmentCreateForm({
  courseId,
  levels,
  backHref,
}: AssessmentCreateFormProps) {
  // ========================================
  // ESTADO DEL FORMULARIO
  // ========================================

  const [levelId, setLevelId] = useState("");
  const [unitId, setUnitId] = useState("");
  const [showValidation, setShowValidation] = useState(false);
  // ========================================
  // ESTADOS DE CREACIÓN
  // ========================================
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [submissionLocked, setSubmissionLocked] = useState(false);
  const submissionGuard = useRef(false);
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [opensAt, setOpensAt] = useState("");
  const [closesAt, setClosesAt] = useState("");
  const [releaseAt, setReleaseAt] = useState("");
  const [solutionPolicy, setSolutionPolicy] =
    useState<AssessmentSolutionPolicy>("NEVER");
  // ========================================
  // UNIDADES DEL NIVEL SELECCIONADO
  // ========================================
  const selectedLevel = levels.find((level) => level.id === levelId);
  const availableUnits = selectedLevel?.units ?? [];
  // ========================================
  // VALIDACIONES
  // ========================================

  const validation = validateAssessmentForm(
    {
      levelId,
      unitId,
      title,
      instructions,
      solutionPolicy,
      opensAt,
      closesAt,
      releaseAt,
    },
    levels,
  );

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    // Impedir solicitudes simultáneas.

    if (submissionGuard.current) {
      return;
    }

    setShowValidation(true);
    setSubmissionError(null);

    // Validar antes de enviar.

    if (!validation.valid) {
      return;
    }

    submissionGuard.current = true;

    setIsSubmitting(true);

    try {
      // Enviar los datos validados.

      const result = await createAdminAssessment(courseId, validation.input);

      // Gestionar errores de la API.

      if (!result.success) {
        setSubmissionError(result.message);

        if (result.uncertain) {
          setSubmissionLocked(true);
        } else {
          submissionGuard.current = false;
        }

        return;
      }

      // Creación confirmada.

      setSubmissionLocked(true);

      // Regresar al listado de borradores.
      // La navegación completa permite consultar
      // nuevamente los datos desde el servidor.

      window.location.replace(`${backHref}&status=DRAFT`);
    } catch {
      // No podemos confirmar el resultado.
      // Evitamos repetir automáticamente la solicitud.

      setSubmissionLocked(true);

      setSubmissionError(
        "No fue posible confirmar la creación. Consulta el listado de evaluaciones antes de volver a intentar.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form
      className="space-y-6"
      onSubmit={handleSubmit}
      aria-busy={isSubmitting}
      noValidate
    >
      <fieldset
        disabled={isSubmitting || submissionLocked}
        className="min-w-0 space-y-6"
      >
        {/* INFORMACIÓN ACADÉMICA */}

        <section className={sectionClass}>
          <div className="flex items-center gap-2">
            <GraduationCap className="size-5" />

            <h2 className="text-lg font-semibold">Información académica</h2>
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            {/* Nivel */}

            <div className="space-y-2">
              <label htmlFor="levelId" className={labelClass}>
                Nivel
              </label>

              <select
                id="levelId"
                className={inputClass}
                value={levelId}
                onChange={(event) => {
                  setLevelId(event.target.value);
                  setUnitId("");
                }}
                disabled={levels.length === 0}
              >
                <option value="">Seleccionar nivel</option>

                {levels.map((level) => (
                  <option key={level.id} value={level.id}>
                    {level.title}
                  </option>
                ))}
              </select>
            </div>

            {/* Unidad */}

            <div className="space-y-2">
              <label htmlFor="unitId" className={labelClass}>
                Unidad
              </label>

              <select
                id="unitId"
                className={inputClass}
                value={unitId}
                onChange={(event) => setUnitId(event.target.value)}
                disabled={!levelId || availableUnits.length === 0}
              >
                <option value="">Seleccionar unidad</option>

                {availableUnits.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unit.title}
                  </option>
                ))}
              </select>

              {levelId && availableUnits.length === 0 && (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  El nivel seleccionado no tiene unidades disponibles.
                </p>
              )}
            </div>
          </div>

          {levels.length === 0 && (
            <p className="text-sm text-amber-600 dark:text-amber-400">
              El curso no tiene niveles disponibles.
            </p>
          )}

          <p className="text-xs text-muted-foreground">
            Las evaluaciones oficiales se asignan a una unidad académica.
          </p>
        </section>

        {/* INFORMACIÓN GENERAL */}

        <section className={sectionClass}>
          <div className="flex items-center gap-2">
            <FileText className="size-5" />

            <h2 className="text-lg font-semibold">Información general</h2>
          </div>

          {/* Título */}

          <div className="space-y-2">
            <label htmlFor="title" className={labelClass}>
              Título de la evaluación *
            </label>

            <input
              id="title"
              type="text"
              className={inputClass}
              placeholder="Ej. Evaluación de saludos y presentaciones"
              value={title}
              maxLength={200}
              onChange={(event) => setTitle(event.target.value)}
            />

            <p className="text-right text-xs text-muted-foreground">
              {title.length}/200 caracteres
            </p>
          </div>

          {/* Instrucciones */}

          <div className="space-y-2">
            <label htmlFor="instructions" className={labelClass}>
              Instrucciones
            </label>

            <textarea
              id="instructions"
              className={`${inputClass} min-h-32 resize-y`}
              placeholder="Escribe las instrucciones para el estudiante..."
              value={instructions}
              maxLength={5000}
              onChange={(event) => setInstructions(event.target.value)}
            />

            <p className="text-right text-xs text-muted-foreground">
              {instructions.length}/5000 caracteres
            </p>
          </div>
        </section>

        {/* CONFIGURACIÓN ACADÉMICA */}

        <section className={sectionClass}>
          <div className="flex items-center gap-2">
            <Settings className="size-5" />

            <h2 className="text-lg font-semibold">Configuración académica</h2>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-lg border bg-muted/30 p-4">
              <p className="text-xs text-muted-foreground">Nota mínima</p>

              <p className="mt-2 text-2xl font-semibold">70/100</p>
            </div>

            <div className="rounded-lg border bg-muted/30 p-4">
              <p className="text-xs text-muted-foreground">
                Intentos permitidos
              </p>

              <p className="mt-2 text-2xl font-semibold">2</p>
            </div>

            <div className="rounded-lg border bg-muted/30 p-4">
              <p className="text-xs text-muted-foreground">
                Calificación conservada
              </p>

              <p className="mt-2 text-lg font-semibold">La más alta</p>
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-lg bg-muted p-3">
            <Info className="mt-0.5 size-4 shrink-0" />

            <p className="text-xs text-muted-foreground">
              Estos parámetros forman parte de las reglas académicas
              establecidas para las evaluaciones oficiales y no pueden
              modificarse.
            </p>
          </div>
        </section>

        {/* DISPONIBILIDAD */}

        <section className={sectionClass}>
          <div className="flex items-center gap-2">
            <CalendarDays className="size-5" />

            <h2 className="text-lg font-semibold">Disponibilidad</h2>
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            {/* Apertura */}

            <div className="space-y-2">
              <label htmlFor="opensAt" className={labelClass}>
                Fecha de apertura
              </label>

              <input
                id="opensAt"
                type="datetime-local"
                className={inputClass}
                value={opensAt}
                onChange={(event) => setOpensAt(event.target.value)}
              />
            </div>

            {/* Cierre */}

            <div className="space-y-2">
              <label htmlFor="closesAt" className={labelClass}>
                Fecha de cierre
              </label>

              <input
                id="closesAt"
                type="datetime-local"
                className={inputClass}
                value={closesAt}
                onChange={(event) => setClosesAt(event.target.value)}
              />
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            Las fechas de apertura y cierre son opcionales. Todas las fechas se
            interpretan en horario de Guatemala (UTC-06:00).
          </p>

          {/* Soluciones */}

          <div className="space-y-2">
            <label htmlFor="solutionPolicy" className={labelClass}>
              Disponibilidad de soluciones
            </label>

            <select
              id="solutionPolicy"
              className={inputClass}
              value={solutionPolicy}
              onChange={(event) => {
                const value: AssessmentSolutionPolicy =
                  event.target.value === "AFTER_RELEASE"
                    ? "AFTER_RELEASE"
                    : "NEVER";

                setSolutionPolicy(value);

                if (value === "NEVER") {
                  setReleaseAt("");
                }
              }}
            >
              <option value="NEVER">No mostrar soluciones</option>

              <option value="AFTER_RELEASE">
                Mostrar después de una fecha establecida
              </option>
            </select>
          </div>

          {/* Fecha de liberación */}

          {solutionPolicy === "AFTER_RELEASE" && (
            <div className="space-y-2">
              <label htmlFor="releaseAt" className={labelClass}>
                Fecha de liberación de soluciones *
              </label>

              <input
                id="releaseAt"
                type="datetime-local"
                className={inputClass}
                value={releaseAt}
                onChange={(event) => setReleaseAt(event.target.value)}
              />

              <p className="text-xs text-muted-foreground">
                Debe ser igual o posterior a la fecha de cierre.
              </p>
            </div>
          )}
        </section>
      </fieldset>

      {/* RESULTADO DE VALIDACIÓN */}

      {showValidation && !validation.valid && (
        <div
          role="alert"
          className="space-y-3 rounded-xl border border-destructive/30 bg-destructive/5 p-5"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="size-5 text-destructive" />

            <h3 className="font-semibold text-destructive">
              Revisa los siguientes datos
            </h3>
          </div>

          <ul className="list-disc space-y-1 pl-6 text-sm text-destructive">
            {validation.errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        </div>
      )}

      {/* ERROR DE CREACIÓN */}

      {submissionError && (
        <div
          role="alert"
          className="space-y-3 rounded-xl border border-destructive/30 bg-destructive/5 p-5"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="size-5 text-destructive" />

            <h3 className="font-semibold text-destructive">
              No fue posible completar la operación
            </h3>
          </div>

          <p className="text-sm text-destructive">{submissionError}</p>

          {submissionLocked && (
            <p className="text-sm text-muted-foreground">
              Consulta el listado de evaluaciones para comprobar si el registro
              fue creado antes de volver a intentarlo.
            </p>
          )}
        </div>
      )}

      {/* ACCIONES */}

      <div className="flex flex-wrap justify-end gap-3">
        {isSubmitting ? (
          <Button type="button" variant="outline" disabled>
            Cancelar
          </Button>
        ) : (
          <Button variant="outline" asChild>
            <Link href={backHref}>
              {submissionLocked ? "Consultar evaluaciones" : "Cancelar"}
            </Link>
          </Button>
        )}

        <Button
          type="submit"
          disabled={isSubmitting || submissionLocked || levels.length === 0}
        >
          {isSubmitting ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              Creando evaluación...
            </>
          ) : (
            <>
              <Save className="size-4" />
              Crear evaluación
            </>
          )}
        </Button>
      </div>

      <p className="text-right text-xs text-muted-foreground">
        La evaluación se creará inicialmente como borrador.
      </p>
    </form>
  );
}
