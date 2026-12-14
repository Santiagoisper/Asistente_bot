-- 0035 — Delegaciones del equipo del estudio (paso 3 de Visitas; docs/decisions/delegacion-equipo-estudio.md).
-- Quién tiene delegada qué tarea en un estudio, desde cuándo, y de dónde viene el dato (Alphi o espejo del CRF).
-- Aditiva: una tabla nueva, ninguna fila existente cambia. Se puede aplicar antes que el código y el código
-- anterior sigue andando con ella. Repetible.
--
-- study_delegations es de SOLO AGREGAR (como subject_visits): cada fila es un hecho («delegación otorgada» o
-- «baja de una delegación»). Para revocar se agrega una fila 'revoked' que apunta a la original (revokes_id);
-- la original no se toca. Una delegación está vigente si tiene una fila 'granted' sin ninguna 'revoked' y la
-- fecha cae entre valid_from y valid_until. Límite honesto: el dueño de la base puede apagar los disparadores;
-- esto frena errores y cambios desde la app, no a quien administra la base.
-- No lleva datos de pacientes ni texto libre: roles y tareas son listas cerradas.
CREATE TABLE IF NOT EXISTS "study_delegations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"study_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"user_id" text NOT NULL,
	"study_role" text,
	"tasks" text[],
	"valid_from" date,
	"valid_until" date,
	"origin" text,
	"revokes_id" uuid,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "study_delegations_kind_check" CHECK ("kind" IN ('granted', 'revoked')),
	CONSTRAINT "study_delegations_role_check" CHECK ("study_role" IS NULL OR "study_role" IN ('pi', 'sub_i', 'coordinacion', 'otro')),
	CONSTRAINT "study_delegations_origin_check" CHECK ("origin" IS NULL OR "origin" IN ('alphi', 'espejo_crf')),
	CONSTRAINT "study_delegations_tasks_check" CHECK ("tasks" IS NULL OR ("tasks" <@ ARRAY['visitas', 'consentimiento', 'evolucion', 'medicacion', 'extracciones', 'otras']::text[] AND cardinality("tasks") > 0)),
	CONSTRAINT "study_delegations_dates_check" CHECK ("valid_until" IS NULL OR "valid_from" IS NULL OR "valid_until" >= "valid_from"),
	CONSTRAINT "study_delegations_shape_check" CHECK (
		("kind" = 'granted' AND "study_role" IS NOT NULL AND "tasks" IS NOT NULL AND "valid_from" IS NOT NULL AND "origin" IS NOT NULL AND "revokes_id" IS NULL)
		OR ("kind" = 'revoked' AND "revokes_id" IS NOT NULL AND "study_role" IS NULL AND "tasks" IS NULL AND "valid_from" IS NULL AND "valid_until" IS NULL AND "origin" IS NULL)
	)
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "study_delegations" ADD CONSTRAINT "study_delegations_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "study_delegations" ADD CONSTRAINT "study_delegations_study_id_fk" FOREIGN KEY ("study_id") REFERENCES "studies"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "study_delegations" ADD CONSTRAINT "study_delegations_revokes_id_fk" FOREIGN KEY ("revokes_id") REFERENCES "study_delegations"("id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "study_delegations_org_study_idx" ON "study_delegations" USING btree ("organization_id","study_id","user_id","recorded_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "study_delegations_one_revoke_idx" ON "study_delegations" USING btree ("revokes_id") WHERE "revokes_id" IS NOT NULL;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "study_delegations_block_change"() RETURNS trigger AS $$
BEGIN
	RAISE EXCEPTION 'study_delegations es de solo agregar: no se puede % filas', lower(TG_OP)
		USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS "study_delegations_no_update_delete" ON "study_delegations";--> statement-breakpoint
CREATE TRIGGER "study_delegations_no_update_delete" BEFORE UPDATE OR DELETE ON "study_delegations" FOR EACH ROW EXECUTE FUNCTION "study_delegations_block_change"();--> statement-breakpoint
DROP TRIGGER IF EXISTS "study_delegations_no_truncate" ON "study_delegations";--> statement-breakpoint
CREATE TRIGGER "study_delegations_no_truncate" BEFORE TRUNCATE ON "study_delegations" FOR EACH STATEMENT EXECUTE FUNCTION "study_delegations_block_change"();
