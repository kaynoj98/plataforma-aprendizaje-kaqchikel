import { AppError } from "../../errors/app-error.js";

import { studentAssessmentRepository } from "./assessment.student-repository.js";

import type { StudentAssessmentListQuery } from "./assessment.student-schema.js";

import type {
  StudentAssessmentListDto,
  StudentAssessmentDetailDto,
} from "./assessment.student-dto.js";

async function safely<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }

    throw new AppError(
      500,
      "STUDENT_ASSESSMENT_READ_FAILED",
      "No fue posible consultar las evaluaciones.",
    );
  }
}

export const studentAssessmentService = {
  async list(
    courseId: string,
    userId: string,
    query: StudentAssessmentListQuery,
  ): Promise<StudentAssessmentListDto> {
    return safely(async () => {
      const result = await studentAssessmentRepository.list(
        courseId,
        userId,
        query,
      );

      if (!result) {
        throw new AppError(
          404,
          "COURSE_NOT_FOUND",
          "El curso no está disponible.",
        );
      }

      return result;
    });
  },

  async detail(
    id: string,
    userId: string,
  ): Promise<StudentAssessmentDetailDto> {
    return safely(async () => {
      const result = await studentAssessmentRepository.detail(id, userId);

      if (!result) {
        throw new AppError(
          404,
          "ASSESSMENT_NOT_FOUND",
          "La evaluación no está disponible.",
        );
      }

      return result;
    });
  },
};
