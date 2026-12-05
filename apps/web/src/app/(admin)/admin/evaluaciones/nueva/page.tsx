import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, ClipboardList, GraduationCap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requireAdmin } from "@/lib/auth";
import { readCourse, children } from "@/lib/admin-academics";
import { listAdminAssessments } from "@/lib/admin-assessments";
import { AssessmentCreateForm } from "@/components/assessments/assessment-create-form";

// ==========================================
// METADATOS
// ==========================================

export const metadata: Metadata = {
  title: "Nueva evaluación oficial",
};

const basePath = "/admin/evaluaciones";

// ==========================================
// PARÁMETROS
// ==========================================

type PageProps = {
  searchParams: Promise<{
    courseId?: string | string[];
    page?: string | string[];
  }>;
};

// ==========================================
// PÁGINA
// ==========================================

export default async function NewAssessmentPage({ searchParams }: PageProps) {
  await requireAdmin();

  const params = await searchParams;

  // ========================================
  // VALIDAR PARÁMETROS
  // ========================================

  if (typeof params.courseId !== "string" || !params.courseId) {
    redirect(basePath);
  }

  const page = params.page === undefined ? 1 : Number(params.page);

  if (
    Array.isArray(params.page) ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 1000000
  ) {
    redirect(basePath);
  }

  // ========================================
  // CONSULTAR CURSO
  // ========================================

  const course = await readCourse(params.courseId);

  const backHref = `${basePath}?courseId=${course.id}&page=${page}`;

  // ========================================
  // VERIFICAR DISPONIBILIDAD DEL MÓDULO
  // ========================================

  const availability = await listAdminAssessments(course.id, {
    page: 1,
    pageSize: 1,
  });

  if (!availability.available) {
    redirect(backHref);
  }

  // ========================================
  // CONSULTAR NIVELES
  // ========================================

  const levels = await children("courses", course.id, "levels");

  const availableLevels = await Promise.all(
    levels
      .filter((level) => level.status !== "ARCHIVED")
      .map(async (level) => {
        const units = await children("levels", level.id, "units");

        return {
          id: level.id,
          title: level.title,
          units: units
            .filter((unit) => unit.status !== "ARCHIVED")
            .map((unit) => ({
              id: unit.id,
              title: unit.title,
            })),
        };
      }),
  );

  // ========================================
  // INTERFAZ
  // ========================================

  return (
    <section className="mx-auto max-w-4xl space-y-6">
      <Button variant="outline" asChild>
        <Link href={backHref}>
          <ArrowLeft className="size-4" />
          Volver a evaluaciones
        </Link>
      </Button>

      {/* Encabezado */}

      <div className="flex items-center gap-4">
        <div className="rounded-xl bg-muted p-3">
          <ClipboardList className="size-7" />
        </div>

        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">
            Nueva evaluación oficial
          </h1>

          <p className="text-sm text-muted-foreground">
            Configura una evaluación para medir el aprendizaje de los
            estudiantes.
          </p>
        </div>
      </div>

      {/* Curso seleccionado */}

      <div className="flex items-center gap-4 rounded-xl border bg-card p-5">
        <div className="rounded-lg bg-muted p-3">
          <GraduationCap className="size-6" />
        </div>

        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">Curso seleccionado</p>

          <h2 className="font-semibold">{course.title}</h2>
        </div>
      </div>

      {/* Formulario */}

      <AssessmentCreateForm
        courseId={course.id}
        levels={availableLevels}
        backHref={backHref}
      />
    </section>
  );
}
