import Link from "next/link";
import {
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  AlertCircle,
  Plus,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { listAdminAssessments } from "@/lib/admin-assessments";
import type { AssessmentStatus } from "@/lib/admin-assessments";
import { AssessmentTable } from "./assessment-table";

type AssessmentDirectoryProps = {
  courseId: string;
  coursePage: number;
  assessmentPage: number;
  status?: AssessmentStatus;
};

const filters: {
  label: string;
  value?: AssessmentStatus;
}[] = [
  { label: "Todas" },
  { label: "Borradores", value: "DRAFT" },
  { label: "Publicadas", value: "PUBLISHED" },
  { label: "Archivadas", value: "ARCHIVED" },
];

export async function AssessmentDirectory({
  courseId,
  coursePage,
  assessmentPage,
  status,
}: AssessmentDirectoryProps) {
  const result = await listAdminAssessments(courseId, {
    page: assessmentPage,
    pageSize: 20,
    status,
  });

  function buildHref(page: number, selectedStatus?: AssessmentStatus) {
    const params = new URLSearchParams({
      courseId,
      page: String(coursePage),
      assessmentPage: String(page),
    });

    if (selectedStatus) {
      params.set("status", selectedStatus);
    }

    return `/admin/evaluaciones?${params}`;
  }

  // Módulo oficial no disponible

  if (!result.available) {
    return (
      <div
        className="flex items-start gap-4
                      rounded-xl border
                      border-amber-500/30
                      bg-amber-500/5 p-5"
      >
        <AlertCircle
          className="mt-0.5 size-5 shrink-0
                     text-amber-600"
          aria-hidden="true"
        />

        <div className="space-y-2">
          <h3 className="font-semibold">Evaluaciones no disponibles</h3>

          <p className="text-sm text-muted-foreground">
            El módulo oficial o el recurso solicitado no está disponible en el
            entorno actual.
          </p>
        </div>
      </div>
    );
  }

  const { data, pagination } = result;

  const last = Math.max(1, pagination.totalPages);

  return (
    <div className="space-y-5">
      {/* Acciones administrativas */}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">Evaluaciones del curso</h2>

          <p className="text-sm text-muted-foreground">
            Administra las evaluaciones oficiales.
          </p>
        </div>

        <Button asChild>
          <Link
            href={`/admin/evaluaciones/nueva?courseId=${courseId}&page=${coursePage}`}
          >
            <Plus className="size-4" />
            Nueva evaluación
          </Link>
        </Button>
      </div>

      {/* Resumen del filtro actual */}

      <div
        className="flex items-center gap-4
                      rounded-xl border bg-card p-5"
      >
        <div className="rounded-lg bg-muted p-3">
          <ClipboardList className="size-6" aria-hidden="true" />
        </div>

        <div>
          <p className="text-sm text-muted-foreground">
            {status ? "Evaluaciones filtradas" : "Evaluaciones registradas"}
          </p>

          <p className="text-2xl font-semibold">{pagination.totalItems}</p>
        </div>
      </div>

      {/* Filtros */}

      <nav
        aria-label="Filtrar evaluaciones por estado"
        className="flex flex-wrap items-center gap-2"
      >
        {filters.map((filter) => (
          <Button
            key={filter.label}
            variant={status === filter.value ? "default" : "outline"}
            asChild
          >
            <Link
              href={buildHref(1, filter.value)}
              aria-current={status === filter.value ? "page" : undefined}
            >
              {filter.label}
            </Link>
          </Button>
        ))}
      </nav>

      {/* Tabla */}

      {assessmentPage > last ? (
        <div
          className="space-y-3 rounded-xl border
                        bg-card p-5"
        >
          <p className="text-sm text-muted-foreground">
            La página solicitada ya no está disponible.
          </p>

          <Button variant="outline" asChild>
            <Link href={buildHref(last, status)}>Ir a la última página</Link>
          </Button>
        </div>
      ) : (
        <AssessmentTable assessments={data} />
      )}

      {/* Paginación */}

      {last > 1 && assessmentPage <= last && (
        <nav
          aria-label="Paginación de evaluaciones"
          className="flex flex-wrap items-center
                     justify-between gap-3"
        >
          <div>
            {assessmentPage > 1 && (
              <Button variant="outline" asChild>
                <Link href={buildHref(assessmentPage - 1, status)}>
                  <ChevronLeft className="size-4" />
                  Anterior
                </Link>
              </Button>
            )}
          </div>

          <span className="text-sm text-muted-foreground">
            Página {assessmentPage} de {last}
          </span>

          <div>
            {assessmentPage < last && (
              <Button variant="outline" asChild>
                <Link href={buildHref(assessmentPage + 1, status)}>
                  Siguiente
                  <ChevronRight className="size-4" />
                </Link>
              </Button>
            )}
          </div>
        </nav>
      )}
    </div>
  );
}
