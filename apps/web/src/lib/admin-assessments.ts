import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { academicId } from "@/lib/admin-academics";

// ==========================================
// TIPOS DE EVALUACIONES
// ==========================================

export type AssessmentStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";

export type AssessmentVersionSummary = {
  id: string;
  number: number;
  title: string;
  sealedAt: string | null;
};

export type AdminAssessment = {
  id: string;
  courseId: string;
  levelId: string | null;
  unitId: string | null;
  scope: string;
  status: AssessmentStatus;
  revision: number;
  retention: string;
  createdAt: string;
  publishedVersion: AssessmentVersionSummary | null;
  draftVersion: AssessmentVersionSummary | null;
};

export type AssessmentPagination = {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
};

type AssessmentListResponse = {
  success: true;
  data: AdminAssessment[];
  pagination: AssessmentPagination;
};

export type AssessmentListQuery = {
  page?: number;
  pageSize?: number;
  status?: AssessmentStatus;
};

export type AssessmentListResult =
  | {
      available: true;
      data: AdminAssessment[];
      pagination: AssessmentPagination;
    }
  | {
      available: false;
    };

// ==========================================
// CONSULTAR EVALUACIONES DE UN CURSO
// ==========================================

export async function listAdminAssessments(
  courseId: string,
  query: AssessmentListQuery = {},
): Promise<AssessmentListResult> {
  const id = academicId(courseId);

  const session = (await cookies()).get("kaqchikel_session");

  if (!session) {
    redirect("/login");
  }

  const base = process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000";

  const params = new URLSearchParams({
    page: String(query.page ?? 1),
    pageSize: String(query.pageSize ?? 20),
  });

  if (query.status) {
    params.set("status", query.status);
  }

  const response = await fetch(
    `${base}/api/v1/admin/courses/${id}/assessments?${params}`,
    {
      method: "GET",
      cache: "no-store",
      headers: {
        Cookie: `kaqchikel_session=${session.value}`,
        Accept: "application/json",
      },
    },
  );

  if (response.status === 401) {
    redirect("/login");
  }

  if (response.status === 403) {
    redirect("/aprender");
  }

  if (response.status === 404) {
    return {
      available: false,
    };
  }

  if (!response.ok) {
    throw new Error("No fue posible consultar las evaluaciones.");
  }

  const result = (await response.json()) as AssessmentListResponse;

  if (
    result.success !== true ||
    !Array.isArray(result.data) ||
    !result.pagination
  ) {
    throw new Error("La respuesta de evaluaciones no es válida.");
  }

  return {
    available: true,
    data: result.data,
    pagination: result.pagination,
  };
}
