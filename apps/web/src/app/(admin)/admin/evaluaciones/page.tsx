import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ArrowLeft,
  ClipboardList,
  GraduationCap,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { requireAdmin } from "@/lib/auth";
import { listAdminCourses, readCourse } from "@/lib/admin-academics";
import { AssessmentDirectory } from "@/components/assessments/assessment-directory";
import type { AssessmentStatus } from "@/lib/admin-assessments";

// ==========================================
// METADATOS
// ==========================================

export const metadata: Metadata = {
  title: "Evaluaciones oficiales",
};

const basePath = "/admin/evaluaciones";

const statusNames = {
  DRAFT: "Borrador",
  PUBLISHED: "Publicado",
  ARCHIVED: "Archivado",
};

// ==========================================
// PARÁMETROS DE NAVEGACIÓN
// ==========================================

type PageProps = {
  searchParams: Promise<{
    page?: string | string[];
    courseId?: string | string[];
    assessmentPage?: string | string[];
    status?: string | string[];
  }>;
};

// ==========================================
// PÁGINA PRINCIPAL
// ==========================================

export default async function AssessmentsPage({ searchParams }: PageProps) {
  await requireAdmin();

  const params = await searchParams;

  // ========================================
  // VALIDACIÓN DE PÁGINA DE CURSOS
  // ========================================

  const page = params.page === undefined ? 1 : Number(params.page);

  if (
    Array.isArray(params.page) ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 1000000 ||
    Array.isArray(params.courseId)
  ) {
    redirect(basePath);
  }

  // ========================================
  // VALIDACIÓN DE PÁGINA DE EVALUACIONES
  // ========================================

  const assessmentPage =
    params.assessmentPage === undefined ? 1 : Number(params.assessmentPage);

  if (
    Array.isArray(params.assessmentPage) ||
    !Number.isSafeInteger(assessmentPage) ||
    assessmentPage < 1 ||
    assessmentPage > 1000000
  ) {
    redirect(basePath);
  }

  // ========================================
  // VALIDACIÓN DEL FILTRO DE ESTADO
  // ========================================

  const rawStatus = params.status;

  let status: AssessmentStatus | undefined;

  if (rawStatus !== undefined) {
    if (
      rawStatus !== "DRAFT" &&
      rawStatus !== "PUBLISHED" &&
      rawStatus !== "ARCHIVED"
    ) {
      redirect(basePath);
    }

    status = rawStatus;
  }

  // ========================================
  // CURSO SELECCIONADO
  // ========================================

  if (params.courseId) {
    const course = await readCourse(params.courseId);

    return (
      <section className="space-y-6">
        {/* Regresar al listado de cursos */}

        <Button variant="outline" asChild>
          <Link href={`${basePath}?page=${page}`}>
            <ArrowLeft className="size-4" />
            Volver a los cursos
          </Link>
        </Button>

        {/* Encabezado del curso */}

        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            Evaluaciones oficiales
          </p>

          <h1
            className="wrap-break-words text-2xl
                         font-semibold tracking-tight"
          >
            {course.title}
          </h1>

          <p className="text-sm text-muted-foreground">{course.description}</p>
        </div>

        {/* Listado de evaluaciones */}

        <AssessmentDirectory
          courseId={course.id}
          coursePage={page}
          assessmentPage={assessmentPage}
          status={status}
        />
      </section>
    );
  }

  // ========================================
  // LISTADO DE CURSOS
  // ========================================

  const result = await listAdminCourses(page);

  const last = Math.max(1, result.pagination.totalPages);

  if (page > last) {
    redirect(`${basePath}?page=${last}`);
  }

  return (
    <section className="space-y-6">
      {/* Encabezado */}

      <div className="space-y-1">
        <h1
          className="text-2xl font-semibold
                       tracking-tight"
        >
          Evaluaciones oficiales
        </h1>

        <p className="text-sm text-muted-foreground">
          Selecciona un curso para administrar sus evaluaciones oficiales.
        </p>
      </div>

      {/* Resumen */}

      <div
        className="flex items-center gap-4
                      rounded-xl border bg-card p-5"
      >
        <div className="rounded-lg bg-muted p-3">
          <GraduationCap className="size-6" aria-hidden="true" />
        </div>

        <div>
          <p className="text-sm text-muted-foreground">Cursos registrados</p>

          <p className="text-2xl font-semibold">
            {result.pagination.totalItems}
          </p>
        </div>
      </div>

      {/* Listado de cursos */}

      <div className="space-y-4">
        <h2 className="text-lg font-semibold">Seleccionar curso</h2>

        {result.data.length === 0 && (
          <div
            className="rounded-xl border
                          border-dashed p-8 text-center"
          >
            <p className="text-sm text-muted-foreground">
              Aún no hay cursos registrados.
            </p>
          </div>
        )}

        <ul className="grid gap-4 md:grid-cols-2">
          {result.data.map((course) => (
            <li
              key={course.id}
              className="flex min-w-0 flex-col gap-4
                         rounded-xl border bg-card p-5"
            >
              {/* Icono y estado */}

              <div className="flex items-center gap-3">
                <div className="rounded-lg bg-muted p-3">
                  <GraduationCap className="size-5" aria-hidden="true" />
                </div>

                <span
                  className="rounded-full border
                                 px-2.5 py-1 text-xs
                                 text-muted-foreground"
                >
                  {statusNames[course.status]}
                </span>
              </div>

              {/* Información del curso */}

              <div className="flex-1 space-y-2">
                <h3
                  className="wrap-break-words text-lg
                               font-semibold"
                >
                  {course.title}
                </h3>

                <p
                  className="line-clamp-3 text-sm
                              text-muted-foreground"
                >
                  {course.description ?? "Sin descripción."}
                </p>
              </div>

              {/* Acceso a las evaluaciones */}

              <Button variant="outline" className="w-full" asChild>
                <Link href={`${basePath}?courseId=${course.id}&page=${page}`}>
                  <ClipboardList className="size-4" />
                  Ver evaluaciones
                </Link>
              </Button>
            </li>
          ))}
        </ul>
      </div>

      {/* Paginación de cursos */}

      {last > 1 && (
        <nav
          aria-label="Paginación de cursos"
          className="flex flex-wrap items-center
                     justify-between gap-3"
        >
          <div>
            {page > 1 && (
              <Button variant="outline" asChild>
                <Link href={`${basePath}?page=${page - 1}`}>
                  <ChevronLeft className="size-4" />
                  Anterior
                </Link>
              </Button>
            )}
          </div>

          <span className="text-sm text-muted-foreground">
            Página {page} de {last}
          </span>

          <div>
            {page < last && (
              <Button variant="outline" asChild>
                <Link href={`${basePath}?page=${page + 1}`}>
                  Siguiente
                  <ChevronRight className="size-4" />
                </Link>
              </Button>
            )}
          </div>
        </nav>
      )}
    </section>
  );
}
