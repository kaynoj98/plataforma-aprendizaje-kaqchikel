import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { createAdminAssessmentRouter } from "./modules/assessments/assessment.routes.js";
import { createStudentAssessmentRouter } from "./modules/assessments/assessment.student-routes.js";
import { createAssessmentAttemptRouter } from "./modules/assessments/assessment.attempt-routes.js";
import { env } from "./config/envSchema.js";
import { errorHandler } from "./middlewares/error-handler.js";
import { notFoundHandler } from "./middlewares/not-found.js";
import { healthRouter } from "./routes/health.routes.js";
import { activityRouter } from "./modules/activities/activity.routes.js";
import {
  adminEnrollmentRouter,
  enrollmentRouter,
} from "./modules/enrollments/enrollment.routes.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { adminUserRouter, userRouter } from "./modules/users/user.routes.js";
import {
  adminCourseRouter,
  courseRouter,
  publicCourseRouter,
} from "./modules/courses/course.routes.js";
import {
  adminLearningRouter,
  learningRouter,
  publicLessonRouter,
} from "./modules/learning-structure/learning-structure.routes.js";
import { adminContentBlockRouter } from "./modules/content-blocks/content-block.routes.js";
import { adminMediaRouter, mediaRouter } from "./modules/media/media.routes.js";
import {
  adminVocabularyRouter,
  publicVocabularyRouter,
  adminLessonVocabularyRouter,
  lessonVocabularyRouter,
} from "./modules/vocabulary/vocabulary.routes.js";

export const app = express();

app.disable("x-powered-by");
app.use(helmet());
app.use(
  cors({
    origin: env.WEB_ORIGIN,
    credentials: true,
  }),
);

// D2: procesamiento HTTP aislado de intentos oficiales.
app.use("/api/v1", createAssessmentAttemptRouter());

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
app.use(cookieParser());

app.use("/api/v1/health", healthRouter);
app.use("/api/v1/admin", createAdminAssessmentRouter());
app.use("/api/v1", createStudentAssessmentRouter());
app.use("/api/v1/enrollments", enrollmentRouter);
app.use("/api/v1/admin", adminEnrollmentRouter);
app.use("/api/v1/auth", authRouter);
app.use("/api/v1/users", userRouter);
app.use("/api/v1/admin/users", adminUserRouter);
app.use("/api/v1/public/courses", publicCourseRouter);
app.use("/api/v1/courses", courseRouter);
app.use("/api/v1/admin/courses", adminCourseRouter);
app.use("/api/v1/public/courses", publicCourseRouter);
app.use("/api/v1/courses", courseRouter);
app.use("/api/v1/admin/courses", adminCourseRouter);
app.use("/api/v1/courses", learningRouter);
app.use("/api/v1/lessons", publicLessonRouter);
app.use("/api/v1/admin", adminLearningRouter);
app.use("/api/v1/admin", adminContentBlockRouter);
app.use("/api/v1/media", mediaRouter);
app.use("/api/v1/admin/media", adminMediaRouter);
app.use("/api/v1/admin/vocabulary", adminVocabularyRouter);
app.use("/api/v1/vocabulary", publicVocabularyRouter);
app.use("/api/v1/admin/lessons", adminLessonVocabularyRouter);
app.use("/api/v1/lessons", lessonVocabularyRouter);
app.use("/api/v1", activityRouter);
app.use(notFoundHandler);
app.use(errorHandler);
