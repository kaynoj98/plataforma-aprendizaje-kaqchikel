import { ClipboardList } from "lucide-react";

import type {
  AdminAssessment,
  AssessmentStatus,
} from "@/lib/admin-assessments";

type AssessmentTableProps = {
  assessments: AdminAssessment[];
};

const statusNames: Record<AssessmentStatus, string> = {
  DRAFT: "Borrador",
  PUBLISHED: "Publicada",
  ARCHIVED: "Archivada",
};

const statusStyles: Record<AssessmentStatus, string> = {
  DRAFT:
    "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",

  PUBLISHED:
    "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",

  ARCHIVED: "border-border bg-muted text-muted-foreground",
};

function formatDate(value: string) {
  return new Intl.DateTimeFormat("es-GT", {
    dateStyle: "medium",
    timeZone: "America/Guatemala",
  }).format(new Date(value));
}

export function AssessmentTable({ assessments }: AssessmentTableProps) {
  // Estado vacío

  if (assessments.length === 0) {
    return (
      <div
        className="flex min-h-64 flex-col
                      items-center justify-center
                      gap-4 rounded-xl border
                      border-dashed bg-card p-8
                      text-center"
      >
        <div className="rounded-full bg-muted p-4">
          <ClipboardList
            className="size-8 text-muted-foreground"
            aria-hidden="true"
          />
        </div>

        <div className="space-y-2">
          <h3 className="font-semibold">No se encontraron evaluaciones</h3>

          <p
            className="max-w-md text-sm
                        text-muted-foreground"
          >
            No hay evaluaciones que coincidan con los filtros seleccionados.
          </p>
        </div>
      </div>
    );
  }

  // Tabla de evaluaciones

  return (
    <div
      className="overflow-x-auto rounded-xl
                    border bg-card"
    >
      <table
        className="w-full text-left text-sm"
        aria-label="Evaluaciones oficiales"
      >
        <thead className="border-b bg-muted/50">
          <tr>
            <th scope="col" className="p-4 font-medium">
              Evaluación
            </th>

            <th scope="col" className="p-4 font-medium">
              Estado
            </th>

            <th scope="col" className="p-4 font-medium">
              Versión
            </th>

            <th scope="col" className="p-4 font-medium">
              Fecha de creación
            </th>
          </tr>
        </thead>

        <tbody className="divide-y">
          {assessments.map((assessment) => {
            const version =
              assessment.publishedVersion ?? assessment.draftVersion;

            const title = version?.title ?? "Evaluación sin versión";

            return (
              <tr
                key={assessment.id}
                className="transition-colors
                           hover:bg-muted/30"
              >
                {/* Nombre de la evaluación */}

                <td className="min-w-52 p-4">
                  <div className="flex items-start gap-3">
                    <div className="rounded-lg bg-muted p-2">
                      <ClipboardList className="size-5" aria-hidden="true" />
                    </div>

                    <div className="space-y-1">
                      <p className="wrap-break-words font-medium">{title}</p>

                      <p
                        className="text-xs
                                    text-muted-foreground"
                      >
                        {assessment.scope === "UNIT"
                          ? "Evaluación de unidad"
                          : assessment.scope === "LEVEL"
                            ? "Evaluación de nivel"
                            : assessment.scope === "COURSE"
                              ? "Evaluación de curso"
                              : "Evaluación oficial"}
                      </p>
                    </div>
                  </div>
                </td>

                {/* Estado */}

                <td className="p-4">
                  <span
                    className={`inline-flex whitespace-nowrap
                                rounded-full border
                                px-2.5 py-1 text-xs
                                font-medium
                                ${statusStyles[assessment.status]}`}
                  >
                    {statusNames[assessment.status]}
                  </span>
                </td>

                {/* Versiones */}

                <td className="whitespace-nowrap p-4">
                  <div className="space-y-1">
                    {assessment.publishedVersion && (
                      <p className="font-medium">
                        V{assessment.publishedVersion.number}
                        {" · Publicada"}
                      </p>
                    )}

                    {assessment.draftVersion && (
                      <p
                        className="text-xs
                                    text-muted-foreground"
                      >
                        V{assessment.draftVersion.number}
                        {" · Borrador"}
                      </p>
                    )}

                    {!version && (
                      <span className="text-muted-foreground">Sin versión</span>
                    )}
                  </div>
                </td>

                {/* Fecha */}

                <td
                  className="whitespace-nowrap p-4
                               text-muted-foreground"
                >
                  {formatDate(assessment.createdAt)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
