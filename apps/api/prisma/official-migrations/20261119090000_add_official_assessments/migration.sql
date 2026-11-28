-- Generada con Prisma 7.8.0 y complemento de integridad revisado.
BEGIN;
SET LOCAL search_path=public,pg_catalog;
DO $$ BEGIN
 IF current_database() = 'kaqchikel' THEN RAISE EXCEPTION 'Aplicación a la base principal pendiente de autorización'; END IF;
 IF current_database() <> 'kaqchikel_ensayo_20261119_72a1b2c3' THEN RAISE EXCEPTION 'Destino de ensayo no autorizado'; END IF;
END $$;
-- CreateEnum
CREATE TYPE "AssessmentScope" AS ENUM ('COURSE', 'LEVEL', 'UNIT');

-- CreateEnum
CREATE TYPE "AssessmentStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "AssessmentRetention" AS ENUM ('HIGHEST', 'LATEST');

-- CreateEnum
CREATE TYPE "AssessmentSolutionPolicy" AS ENUM ('NEVER', 'AFTER_RELEASE');

-- CreateEnum
CREATE TYPE "AssessmentAttemptState" AS ENUM ('OPEN', 'SUBMITTED', 'EXPIRED');

-- CreateTable
CREATE TABLE "assessments" (
    "id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "level_id" UUID,
    "unit_id" UUID,
    "scope" "AssessmentScope" NOT NULL,
    "status" "AssessmentStatus" NOT NULL DEFAULT 'DRAFT',
    "retention" "AssessmentRetention" NOT NULL DEFAULT 'HIGHEST',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "author_id" UUID NOT NULL,
    "published_version_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assessments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_versions" (
    "id" UUID NOT NULL,
    "assessment_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "instructions" TEXT NOT NULL,
    "pass_mark" DECIMAL(5,2) NOT NULL DEFAULT 70,
    "max_attempts" INTEGER NOT NULL DEFAULT 2,
    "opens_at" TIMESTAMPTZ(3),
    "closes_at" TIMESTAMPTZ(3),
    "solution_policy" "AssessmentSolutionPolicy" NOT NULL DEFAULT 'NEVER',
    "release_at" TIMESTAMPTZ(3),
    "algorithm" VARCHAR(64) NOT NULL,
    "sealed_at" TIMESTAMPTZ(3),

    CONSTRAINT "assessment_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_questions" (
    "id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "type" "ActivityType" NOT NULL,
    "position" INTEGER NOT NULL,
    "prompt" TEXT NOT NULL,
    "weight" DECIMAL(9,4) NOT NULL,
    "rubric" JSONB NOT NULL,
    "media_snapshot" JSONB,
    "feedback" TEXT NOT NULL,
    "media_id" UUID,

    CONSTRAINT "assessment_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_options" (
    "id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "label" TEXT NOT NULL,

    CONSTRAINT "assessment_options_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_matching_pairs" (
    "id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "term" TEXT NOT NULL,
    "translation" TEXT NOT NULL,
    "variant" TEXT,

    CONSTRAINT "assessment_matching_pairs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_attempts" (
    "id" UUID NOT NULL,
    "assessment_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "request_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "state" "AssessmentAttemptState" NOT NULL DEFAULT 'OPEN',
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3),

    CONSTRAINT "assessment_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_responses" (
    "attempt_id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "assessment_responses_pkey" PRIMARY KEY ("attempt_id","question_id")
);

-- CreateTable
CREATE TABLE "assessment_submissions" (
    "attempt_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "request_hash" CHAR(64) NOT NULL,
    "earned" DECIMAL(16,4) NOT NULL,
    "possible" DECIMAL(16,4) NOT NULL,
    "original_score" DECIMAL(24,18) NOT NULL,
    "pass_mark" DECIMAL(5,2) NOT NULL,
    "passed" BOOLEAN NOT NULL,
    "algorithm" VARCHAR(64) NOT NULL,
    "retention" "AssessmentRetention" NOT NULL,
    "submitted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assessment_submissions_pkey" PRIMARY KEY ("attempt_id")
);

-- CreateTable
CREATE TABLE "assessment_item_results" (
    "attempt_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "final_answer" JSONB,
    "earned" DECIMAL(9,4) NOT NULL,
    "possible" DECIMAL(9,4) NOT NULL,

    CONSTRAINT "assessment_item_results_pkey" PRIMARY KEY ("attempt_id","question_id")
);

-- CreateTable
CREATE TABLE "assessment_grade_reviews" (
    "id" UUID NOT NULL,
    "attempt_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "request_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "previous_score" DECIMAL(24,18) NOT NULL,
    "revised_score" DECIMAL(5,2) NOT NULL,
    "previous_passed" BOOLEAN NOT NULL,
    "revised_passed" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assessment_grade_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assessments_course_id_status_idx" ON "assessments"("course_id", "status");

-- CreateIndex
CREATE INDEX "assessments_level_id_idx" ON "assessments"("level_id");

-- CreateIndex
CREATE INDEX "assessments_unit_id_idx" ON "assessments"("unit_id");

-- CreateIndex
CREATE UNIQUE INDEX "assessments_id_course_id_key" ON "assessments"("id", "course_id");

-- CreateIndex
CREATE UNIQUE INDEX "assessments_published_version_id_id_key" ON "assessments"("published_version_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_versions_assessment_id_number_key" ON "assessment_versions"("assessment_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "official_one_draft" ON "assessment_versions"("assessment_id") WHERE ("sealed_at" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "assessment_versions_id_assessment_id_key" ON "assessment_versions"("id", "assessment_id");

-- CreateIndex
CREATE INDEX "assessment_questions_media_id_idx" ON "assessment_questions"("media_id");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_questions_version_id_position_key" ON "assessment_questions"("version_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_questions_id_version_id_key" ON "assessment_questions"("id", "version_id");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_options_question_id_position_key" ON "assessment_options"("question_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_matching_pairs_question_id_position_key" ON "assessment_matching_pairs"("question_id", "position");

-- CreateIndex
CREATE INDEX "assessment_attempts_assessment_id_state_idx" ON "assessment_attempts"("assessment_id", "state");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_attempts_id_version_id_key" ON "assessment_attempts"("id", "version_id");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_attempts_enrollment_id_assessment_id_number_key" ON "assessment_attempts"("enrollment_id", "assessment_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_attempts_enrollment_id_request_id_key" ON "assessment_attempts"("enrollment_id", "request_id");

-- CreateIndex
CREATE UNIQUE INDEX "official_one_open" ON "assessment_attempts"("enrollment_id", "assessment_id") WHERE ("state" = 'OPEN');

-- CreateIndex
CREATE INDEX "assessment_submissions_submitted_at_idx" ON "assessment_submissions"("submitted_at");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_submissions_attempt_id_version_id_key" ON "assessment_submissions"("attempt_id", "version_id");

-- CreateIndex
CREATE INDEX "assessment_grade_reviews_author_id_idx" ON "assessment_grade_reviews"("author_id");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_grade_reviews_attempt_id_number_key" ON "assessment_grade_reviews"("attempt_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_grade_reviews_attempt_id_request_id_key" ON "assessment_grade_reviews"("attempt_id", "request_id");

-- CreateIndex
CREATE UNIQUE INDEX "course_levels_id_course_id_key" ON "course_levels"("id", "course_id");

-- CreateIndex
CREATE UNIQUE INDEX "course_units_id_level_id_key" ON "course_units"("id", "level_id");

-- CreateIndex
CREATE UNIQUE INDEX "enrollments_id_course_id_key" ON "enrollments"("id", "course_id");

-- AddForeignKey
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_level_id_course_id_fkey" FOREIGN KEY ("level_id", "course_id") REFERENCES "course_levels"("id", "course_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_unit_id_level_id_fkey" FOREIGN KEY ("unit_id", "level_id") REFERENCES "course_units"("id", "level_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_published_version_id_id_fkey" FOREIGN KEY ("published_version_id", "id") REFERENCES "assessment_versions"("id", "assessment_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "assessment_versions" ADD CONSTRAINT "assessment_versions_assessment_id_fkey" FOREIGN KEY ("assessment_id") REFERENCES "assessments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_questions" ADD CONSTRAINT "assessment_questions_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "assessment_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_questions" ADD CONSTRAINT "assessment_questions_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_options" ADD CONSTRAINT "assessment_options_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "assessment_questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_matching_pairs" ADD CONSTRAINT "assessment_matching_pairs_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "assessment_questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_attempts" ADD CONSTRAINT "assessment_attempts_enrollment_id_course_id_fkey" FOREIGN KEY ("enrollment_id", "course_id") REFERENCES "enrollments"("id", "course_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_attempts" ADD CONSTRAINT "assessment_attempts_assessment_id_course_id_fkey" FOREIGN KEY ("assessment_id", "course_id") REFERENCES "assessments"("id", "course_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_attempts" ADD CONSTRAINT "assessment_attempts_version_id_assessment_id_fkey" FOREIGN KEY ("version_id", "assessment_id") REFERENCES "assessment_versions"("id", "assessment_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_responses" ADD CONSTRAINT "assessment_responses_attempt_id_version_id_fkey" FOREIGN KEY ("attempt_id", "version_id") REFERENCES "assessment_attempts"("id", "version_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_responses" ADD CONSTRAINT "assessment_responses_question_id_version_id_fkey" FOREIGN KEY ("question_id", "version_id") REFERENCES "assessment_questions"("id", "version_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_submissions" ADD CONSTRAINT "assessment_submissions_attempt_id_version_id_fkey" FOREIGN KEY ("attempt_id", "version_id") REFERENCES "assessment_attempts"("id", "version_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_item_results" ADD CONSTRAINT "assessment_item_results_attempt_id_version_id_fkey" FOREIGN KEY ("attempt_id", "version_id") REFERENCES "assessment_submissions"("attempt_id", "version_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_item_results" ADD CONSTRAINT "assessment_item_results_question_id_version_id_fkey" FOREIGN KEY ("question_id", "version_id") REFERENCES "assessment_questions"("id", "version_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_grade_reviews" ADD CONSTRAINT "assessment_grade_reviews_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "assessment_submissions"("attempt_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_grade_reviews" ADD CONSTRAINT "assessment_grade_reviews_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

SELECT set_config('kaqchikel.official_ddl_transaction',txid_current()::text,true);
-- Documento de diseño 7.2. Requiere previamente los modelos, FK e índices de propuesta.prisma.txt.
-- SQL para public; ejecutar en el futuro únicamente con el rol de migraciones y search_path controlado.
-- El envoltorio de la futura migración establece este marcador LOCAL con txid_current().
DO $$ BEGIN
 IF current_setting('kaqchikel.official_ddl_transaction',true) IS DISTINCT FROM txid_current()::text THEN
   RAISE EXCEPTION 'Integrar en la misma transacción que el DDL base';
 END IF;
 IF to_regclass('public.assessment_grade_reviews') IS NULL OR NOT EXISTS(
 SELECT 1 FROM pg_constraint WHERE conrelid='public.assessment_responses'::regclass AND contype='f') THEN
   RAISE EXCEPTION 'Faltan tablas o relaciones base';
 END IF;
END $$;
SET LOCAL search_path = pg_catalog, public;

CREATE FUNCTION public.official_manifest_valid(j jsonb, modality text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE obj jsonb; part text; field text;
BEGIN
 IF j IS NULL OR jsonb_typeof(j)<>'object' OR j->'schemaVersion' IS DISTINCT FROM '1'::jsonb
 OR (j-ARRAY['schemaVersion','original','derived'])<>'{}'::jsonb
 OR modality NOT IN ('AUDIO_RECOGNITION','IMAGE_RECOGNITION') THEN RETURN false; END IF;
 FOREACH part IN ARRAY ARRAY['original','derived'] LOOP
   obj:=j->part;
   IF jsonb_typeof(obj) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
   FOREACH field IN ARRAY ARRAY['bucket','key','sha256','mime'] LOOP
     IF jsonb_typeof(obj->field) IS DISTINCT FROM 'string' OR btrim(obj->>field)='' THEN RETURN false; END IF;
   END LOOP;
   IF (obj->>'sha256') !~ '^[a-f0-9]{64}$' OR length(obj->>'key')>500 OR length(obj->>'bucket')>100
   OR jsonb_typeof(obj->'sizeBytes') IS DISTINCT FROM 'number' THEN RETURN false; END IF;
   IF (obj->>'sizeBytes')::numeric NOT BETWEEN 1 AND 1073741824
   OR trunc((obj->>'sizeBytes')::numeric)<>(obj->>'sizeBytes')::numeric THEN RETURN false; END IF;
   IF part='derived' THEN
     IF jsonb_typeof(obj->'processorVersion') IS DISTINCT FROM 'string' OR btrim(obj->>'processorVersion')=''
     OR (obj-ARRAY['bucket','key','sha256','mime','sizeBytes','processorVersion'])<>'{}'::jsonb THEN RETURN false; END IF;
     IF (modality='AUDIO_RECOGNITION' AND obj->>'mime'<>'audio/wav')
     OR (modality='IMAGE_RECOGNITION' AND obj->>'mime'<>'image/webp') THEN RETURN false; END IF;
   ELSE
     IF (obj-ARRAY['bucket','key','sha256','mime','sizeBytes'])<>'{}'::jsonb THEN RETURN false; END IF;
     IF (modality='AUDIO_RECOGNITION' AND obj->>'mime' NOT IN ('audio/mpeg','audio/wav','audio/ogg','audio/mp4'))
     OR (modality='IMAGE_RECOGNITION' AND obj->>'mime' NOT IN ('image/jpeg','image/png','image/webp')) THEN RETURN false; END IF;
   END IF;
 END LOOP;
 RETURN (j->'original'->>'bucket',j->'original'->>'key') IS DISTINCT FROM
        (j->'derived'->>'bucket',j->'derived'->>'key');
END $$;
ALTER TABLE public.assessment_questions ADD CONSTRAINT official_manifest_shape CHECK
 (media_snapshot IS NULL OR (media_id IS NOT NULL AND public.official_manifest_valid(media_snapshot,type::text)));

ALTER TABLE public.assessments ADD CHECK (revision >= 1 AND
 ((scope='COURSE' AND level_id IS NULL AND unit_id IS NULL) OR
  (scope='LEVEL' AND level_id IS NOT NULL AND unit_id IS NULL) OR
  (scope='UNIT' AND level_id IS NOT NULL AND unit_id IS NOT NULL)) AND
 ((status='DRAFT') = (published_version_id IS NULL)));
ALTER TABLE public.assessment_versions ADD CHECK (number >= 1 AND max_attempts >= 1
 AND pass_mark BETWEEN 0 AND 100 AND (opens_at IS NULL OR closes_at IS NULL OR opens_at < closes_at)
 AND ((solution_policy='NEVER' AND release_at IS NULL) OR
 (solution_policy='AFTER_RELEASE' AND release_at IS NOT NULL AND closes_at IS NOT NULL AND release_at >= closes_at)));
ALTER TABLE public.assessment_questions ADD CHECK (position >= 0 AND weight BETWEEN 0.0001 AND 99999.9999
 AND jsonb_typeof(rubric)='object' AND (media_snapshot IS NULL OR
 (media_id IS NOT NULL AND jsonb_typeof(media_snapshot)='object')));
ALTER TABLE public.assessment_options ADD CHECK (position >= 0);
ALTER TABLE public.assessment_matching_pairs ADD CHECK (position >= 0);
ALTER TABLE public.assessment_attempts ADD CHECK (number >= 1 AND revision >= 1 AND (expires_at IS NULL OR expires_at > started_at));
ALTER TABLE public.assessment_submissions ADD CHECK (
 possible BETWEEN 0.0001 AND 999999999999.9999 AND earned BETWEEN 0 AND possible
 AND original_score BETWEEN 0 AND 100 AND pass_mark BETWEEN 0 AND 100
 AND passed=(100*earned >= pass_mark*possible)
 AND original_score=div(2*100*earned*1000000000000000000+possible,2*possible)*0.000000000000000001
 AND request_hash ~ '^[a-f0-9]{64}$');
ALTER TABLE public.assessment_item_results ADD CHECK (possible BETWEEN 0.0001 AND 99999.9999
 AND earned BETWEEN 0 AND possible AND (final_answer IS NOT NULL OR earned=0));
ALTER TABLE public.assessment_grade_reviews ADD CHECK (number >= 1 AND btrim(reason)<>''
 AND previous_score BETWEEN 0 AND 100 AND revised_score BETWEEN 0 AND 100);

CREATE FUNCTION public.official_fail(msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE=msg; END $$;

CREATE FUNCTION public.official_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM public.official_fail('Registro académico inmutable'); RETURN NULL; END $$;

-- Las consultas de comprobación posteriores a una espera requieren snapshots actuales.
CREATE FUNCTION public.official_lock_mode() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('transaction_isolation') <> 'read committed' THEN
   PERFORM public.official_fail('Escrituras oficiales requieren READ COMMITTED y los bloqueos del protocolo');
 END IF;
END $$;

CREATE FUNCTION public.official_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM public.official_lock_mode();
 IF TG_OP='INSERT' THEN
   IF NEW.sealed_at IS NOT NULL THEN PERFORM public.official_fail('Crear primero un borrador'); END IF;
   RETURN NEW;
 END IF;
 IF OLD.sealed_at IS NOT NULL THEN PERFORM public.official_fail('Versión sellada'); END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 IF (NEW.id,NEW.assessment_id,NEW.number) IS DISTINCT FROM (OLD.id,OLD.assessment_id,OLD.number) THEN
   PERFORM public.official_fail('Identidad de versión inmutable');
 END IF;
 IF NEW.sealed_at IS NOT NULL THEN
   IF NOT EXISTS(SELECT 1 FROM public.assessment_questions WHERE version_id=OLD.id)
      OR EXISTS(SELECT 1 FROM public.assessment_questions WHERE version_id=OLD.id AND
        ((type IN ('AUDIO_RECOGNITION','IMAGE_RECOGNITION')) IS DISTINCT FROM
         (media_id IS NOT NULL AND media_snapshot IS NOT NULL))) THEN
     PERFORM public.official_fail('Versión vacía o sin manifiesto multimedia');
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER official_version BEFORE INSERT OR UPDATE OR DELETE ON public.assessment_versions
 FOR EACH ROW EXECUTE FUNCTION public.official_version_guard();

CREATE FUNCTION public.official_content_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rowdata jsonb; vid uuid; sealed timestamptz; m public.media_files%ROWTYPE;
BEGIN
 PERFORM public.official_lock_mode();
 IF TG_OP='DELETE' THEN rowdata:=to_jsonb(OLD); ELSE rowdata:=to_jsonb(NEW); END IF;
 IF TG_OP='UPDATE' AND ((to_jsonb(OLD)->'id') IS DISTINCT FROM (rowdata->'id')
    OR (to_jsonb(OLD)->TG_ARGV[0]) IS DISTINCT FROM (rowdata->TG_ARGV[0])) THEN
   PERFORM public.official_fail('No se puede trasladar contenido');
 END IF;
 IF TG_ARGV[0]='version_id' THEN vid:=(rowdata->>'version_id')::uuid;
 ELSE SELECT version_id INTO STRICT vid FROM public.assessment_questions WHERE id=(rowdata->>'question_id')::uuid;
 END IF;
 SELECT sealed_at INTO STRICT sealed FROM public.assessment_versions WHERE id=vid FOR UPDATE;
 IF sealed IS NOT NULL THEN PERFORM public.official_fail('Contenido sellado'); END IF;
 IF TG_TABLE_NAME='assessment_questions' AND TG_OP<>'DELETE' AND rowdata->>'media_id' IS NOT NULL THEN
   -- Escribir una versión MVCC de la fila también fuerza un conflicto en una
   -- retirada concurrente con snapshot antiguo (REPEATABLE READ/SERIALIZABLE).
   UPDATE public.media_files SET updated_at=updated_at WHERE id=(rowdata->>'media_id')::uuid RETURNING * INTO STRICT m;
   IF m.deleted_at IS NOT NULL OR m.status<>'AVAILABLE' OR NOT
     ((m.media_type='AUDIO' AND rowdata->>'type'='AUDIO_RECOGNITION') OR
      (m.media_type='IMAGE' AND rowdata->>'type'='IMAGE_RECOGNITION')) THEN
      PERFORM public.official_fail('Medio no disponible o de otro tipo');
   END IF;
   IF NEW.media_snapshot IS NOT NULL AND
      (NEW.media_snapshot->'original'->>'bucket',NEW.media_snapshot->'original'->>'key',
       NEW.media_snapshot->'original'->>'mime',NEW.media_snapshot->'original'->>'sizeBytes')
      IS DISTINCT FROM (m.bucket,m.object_key,m.mime_type,m.size_bytes::text) THEN
     PERFORM public.official_fail('Manifiesto ajeno al medio original');
   END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER official_question BEFORE INSERT OR UPDATE OR DELETE ON public.assessment_questions
 FOR EACH ROW EXECUTE FUNCTION public.official_content_guard('version_id');
CREATE TRIGGER official_option BEFORE INSERT OR UPDATE OR DELETE ON public.assessment_options
 FOR EACH ROW EXECUTE FUNCTION public.official_content_guard('question_id');
CREATE TRIGGER official_pair BEFORE INSERT OR UPDATE OR DELETE ON public.assessment_matching_pairs
 FOR EACH ROW EXECUTE FUNCTION public.official_content_guard('question_id');

CREATE FUNCTION public.official_media_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   IF (to_jsonb(NEW)-'updated_at')=(to_jsonb(OLD)-'updated_at') THEN RETURN NEW; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM public.assessment_questions WHERE media_id=OLD.id) THEN
   PERFORM public.official_fail('Medio asociado a una pregunta oficial');
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER official_media BEFORE UPDATE OR DELETE ON public.media_files
 FOR EACH ROW EXECUTE FUNCTION public.official_media_guard();

CREATE FUNCTION public.official_assessment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM public.official_lock_mode();
 IF TG_OP='UPDATE' THEN
   IF OLD.published_version_id IS NOT NULL AND
     ((NEW.course_id,NEW.level_id,NEW.unit_id,NEW.scope) IS DISTINCT FROM
      (OLD.course_id,OLD.level_id,OLD.unit_id,OLD.scope) OR NEW.status='DRAFT'
      OR (OLD.status='ARCHIVED' AND NEW IS DISTINCT FROM OLD)) THEN
     PERFORM public.official_fail('Destino o estado histórico inmutable');
   END IF;
   IF NEW.retention<>OLD.retention AND EXISTS(SELECT 1 FROM public.assessment_attempts WHERE assessment_id=OLD.id) THEN
     PERFORM public.official_fail('Criterio fijado al primer intento');
   END IF;
 END IF;
 IF NEW.published_version_id IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM public.assessment_versions WHERE id=NEW.published_version_id AND assessment_id=NEW.id AND sealed_at IS NOT NULL) THEN
   PERFORM public.official_fail('El puntero debe identificar una versión propia sellada');
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER official_assessment BEFORE INSERT OR UPDATE ON public.assessments
 FOR EACH ROW EXECUTE FUNCTION public.official_assessment_guard();

CREATE FUNCTION public.official_attempt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a public.assessments%ROWTYPE; v public.assessment_versions%ROWTYPE; n bigint;
BEGIN
 PERFORM public.official_lock_mode();
 IF TG_OP='INSERT' THEN
   SELECT * INTO STRICT a FROM public.assessments WHERE id=NEW.assessment_id FOR UPDATE;
   SELECT * INTO STRICT v FROM public.assessment_versions WHERE id=NEW.version_id;
   IF a.status<>'PUBLISHED' OR a.published_version_id IS DISTINCT FROM NEW.version_id OR NEW.state<>'OPEN'
      OR NOT EXISTS(SELECT 1 FROM public.enrollments e JOIN public.users u ON u.id=e.user_id
       WHERE e.id=NEW.enrollment_id AND e.course_id=a.course_id AND u.status='ACTIVE' AND u.role='USER'
       FOR SHARE OF e,u) THEN PERFORM public.official_fail('Inicio no autorizado'); END IF;
   NEW.started_at:=clock_timestamp(); NEW.expires_at:=v.closes_at;
   IF NEW.started_at<v.opens_at OR NEW.started_at>=v.closes_at THEN PERFORM public.official_fail('Fuera de plazo'); END IF;
   SELECT count(*) INTO n FROM public.assessment_attempts WHERE enrollment_id=NEW.enrollment_id AND assessment_id=a.id;
   IF n>=v.max_attempts OR NEW.number<>n+1 THEN PERFORM public.official_fail('Cupo o número de intento inválido'); END IF;
   RETURN NEW;
 END IF;
 IF TG_OP='DELETE' OR OLD.state<>'OPEN' THEN PERFORM public.official_fail('Intento histórico'); END IF;
 IF (to_jsonb(NEW)-ARRAY['state','revision'])<>(to_jsonb(OLD)-ARRAY['state','revision']) OR NEW.revision<>OLD.revision+1 THEN
   PERFORM public.official_fail('Identidad o revisión de intento inválida');
 END IF;
 IF NEW.state='EXPIRED' AND (OLD.expires_at IS NULL OR clock_timestamp()<OLD.expires_at) THEN
   PERFORM public.official_fail('Vencimiento prematuro');
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER official_attempt BEFORE INSERT OR UPDATE OR DELETE ON public.assessment_attempts
 FOR EACH ROW EXECUTE FUNCTION public.official_attempt_guard();

CREATE FUNCTION public.official_open_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE aid uuid; a public.assessment_attempts%ROWTYPE; t timestamptz;
BEGIN
 PERFORM public.official_lock_mode();
 IF TG_OP='DELETE' THEN aid:=OLD.attempt_id; ELSE aid:=NEW.attempt_id; END IF;
 IF TG_OP='UPDATE' THEN
   IF (NEW.attempt_id,NEW.question_id,NEW.version_id) IS DISTINCT FROM (OLD.attempt_id,OLD.question_id,OLD.version_id)
   THEN PERFORM public.official_fail('Respuesta intransferible'); END IF;
 END IF;
 SELECT * INTO STRICT a FROM public.assessment_attempts WHERE id=aid FOR UPDATE;
 t:=clock_timestamp();
 IF a.state<>'OPEN' THEN PERFORM public.official_fail('Intento cerrado'); END IF;
 IF TG_TABLE_NAME<>'assessment_item_results' AND a.expires_at<=t THEN PERFORM public.official_fail('Plazo vencido'); END IF;
 IF TG_TABLE_NAME='assessment_submissions' THEN NEW.submitted_at:=t;
 ELSIF TG_TABLE_NAME='assessment_responses' AND EXISTS(SELECT 1 FROM public.assessment_submissions WHERE attempt_id=aid) THEN
   PERFORM public.official_fail('Entrega iniciada');
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER official_response BEFORE INSERT OR UPDATE OR DELETE ON public.assessment_responses
 FOR EACH ROW EXECUTE FUNCTION public.official_open_write();
CREATE TRIGGER official_receipt_insert BEFORE INSERT ON public.assessment_submissions
 FOR EACH ROW EXECUTE FUNCTION public.official_open_write();
CREATE TRIGGER official_result_insert BEFORE INSERT ON public.assessment_item_results
 FOR EACH ROW EXECUTE FUNCTION public.official_open_write();

CREATE FUNCTION public.official_reconcile() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE aid uuid; a public.assessment_attempts%ROWTYPE; s public.assessment_submissions%ROWTYPE;
 v public.assessment_versions%ROWTYPE; e numeric; p numeric; invalid bigint;
BEGIN
 IF TG_TABLE_NAME='assessment_attempts' THEN aid:=NEW.id; ELSE aid:=NEW.attempt_id; END IF;
 SELECT * INTO STRICT a FROM public.assessment_attempts WHERE id=aid;
 SELECT * INTO s FROM public.assessment_submissions WHERE attempt_id=aid;
 IF (s.attempt_id IS NOT NULL)<>(a.state='SUBMITTED') THEN PERFORM public.official_fail('Estado y entrega incompatibles'); END IF;
 IF s.attempt_id IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO STRICT v FROM public.assessment_versions WHERE id=a.version_id;
 SELECT sum(i.earned),sum(q.weight),count(*) FILTER (WHERE i.question_id IS NULL OR i.possible<>q.weight
 OR i.final_answer IS DISTINCT FROM r.payload OR i.earned NOT IN (0,q.weight))
 INTO e,p,invalid FROM public.assessment_questions q
 LEFT JOIN public.assessment_item_results i ON i.question_id=q.id AND i.attempt_id=aid
 LEFT JOIN public.assessment_responses r ON r.question_id=q.id AND r.attempt_id=aid WHERE q.version_id=v.id;
 IF invalid<>0 OR (e,p,v.pass_mark,v.algorithm) IS DISTINCT FROM (s.earned,s.possible,s.pass_mark,s.algorithm)
 OR s.retention IS DISTINCT FROM (SELECT retention FROM public.assessments WHERE id=a.assessment_id) THEN
   PERFORM public.official_fail('Evidencia, pesos o total incompatibles con versión oficial');
 END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER official_attempt_final AFTER INSERT OR UPDATE ON public.assessment_attempts
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.official_reconcile();
CREATE CONSTRAINT TRIGGER official_submission_final AFTER INSERT ON public.assessment_submissions
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.official_reconcile();

CREATE FUNCTION public.official_review_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s public.assessment_submissions%ROWTYPE; last_review public.assessment_grade_reviews%ROWTYPE;
BEGIN
 PERFORM public.official_lock_mode();
 SELECT * INTO STRICT s FROM public.assessment_submissions WHERE attempt_id=NEW.attempt_id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM public.assessment_attempts WHERE id=s.attempt_id AND state='SUBMITTED')
 OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=NEW.author_id AND role='ADMIN' AND status='ACTIVE' FOR SHARE) THEN
   PERFORM public.official_fail('La rectificación requiere entrega cerrada y autor ADMIN activo');
 END IF;
 SELECT * INTO last_review FROM public.assessment_grade_reviews WHERE attempt_id=NEW.attempt_id ORDER BY number DESC LIMIT 1;
 IF NEW.number<>coalesce(last_review.number,0)+1 OR NEW.previous_score<>coalesce(last_review.revised_score,s.original_score)
 OR NEW.previous_passed<>coalesce(last_review.revised_passed,s.passed) OR NEW.revised_passed<>(NEW.revised_score>=s.pass_mark) THEN
   PERFORM public.official_fail('Cadena de rectificaciones inválida');
 END IF;
 NEW.created_at:=clock_timestamp();
 RETURN NEW;
END $$;
CREATE TRIGGER official_review_insert BEFORE INSERT ON public.assessment_grade_reviews
 FOR EACH ROW EXECUTE FUNCTION public.official_review_guard();
CREATE TRIGGER official_review_history BEFORE UPDATE OR DELETE ON public.assessment_grade_reviews
 FOR EACH ROW EXECUTE FUNCTION public.official_append_only();
CREATE TRIGGER official_receipt_history BEFORE UPDATE OR DELETE ON public.assessment_submissions
 FOR EACH ROW EXECUTE FUNCTION public.official_append_only();
CREATE TRIGGER official_result_history BEFORE UPDATE OR DELETE ON public.assessment_item_results
 FOR EACH ROW EXECUTE FUNCTION public.official_append_only();

COMMIT;
