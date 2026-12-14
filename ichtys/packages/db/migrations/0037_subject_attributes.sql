-- 0037 — Datos del sujeto para filtrar procedimientos (parte B de Visitas; docs/decisions/datos-paciente-filtro-procedimientos.md).
-- Sexo, mes/año de nacimiento y rama de procedimientos de cada sujeto, cargados por una persona. Aditiva: una tabla
-- nueva, ninguna fila existente cambia. Se puede aplicar antes que el código y el código anterior sigue andando
-- con ella. Repetible.
--
-- subject_attributes es de SOLO AGREGAR (como subject_visits y study_delegations): una corrección es una fila nueva
-- y la vigente es la última del sujeto; no se edita ni se borra. Cada fila lleva los tres datos (los que no cambian
-- se copian de la anterior), así leer la vigente es leer una sola fila. Cada dato va en su columna cifrada
-- (sufijo _encrypted, regla R5); NULL = «no cargado», nunca «no». En claro solo van identificadores y cuándo.
-- Límite honesto: el dueño de la base puede apagar los disparadores; esto frena errores y cambios desde la app,
-- no a quien administra la base.
CREATE TABLE IF NOT EXISTS "subject_attributes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"study_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"sex_encrypted" text,
	"birth_month_encrypted" text,
	"arm_encrypted" text,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "subject_attributes_not_empty_check" CHECK ("sex_encrypted" IS NOT NULL OR "birth_month_encrypted" IS NOT NULL OR "arm_encrypted" IS NOT NULL)
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "subject_attributes" ADD CONSTRAINT "subject_attributes_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "subject_attributes" ADD CONSTRAINT "subject_attributes_study_id_fk" FOREIGN KEY ("study_id") REFERENCES "studies"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "subject_attributes" ADD CONSTRAINT "subject_attributes_subject_id_fk" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "subject_attributes_org_study_subject_idx" ON "subject_attributes" USING btree ("organization_id","study_id","subject_id","recorded_at");--> statement-breakpoint
CREATE OR REPLACE FUNCTION "subject_attributes_block_change"() RETURNS trigger AS $$
BEGIN
	RAISE EXCEPTION 'subject_attributes es de solo agregar: no se puede % filas', lower(TG_OP)
		USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS "subject_attributes_no_update_delete" ON "subject_attributes";--> statement-breakpoint
CREATE TRIGGER "subject_attributes_no_update_delete" BEFORE UPDATE OR DELETE ON "subject_attributes" FOR EACH ROW EXECUTE FUNCTION "subject_attributes_block_change"();--> statement-breakpoint
DROP TRIGGER IF EXISTS "subject_attributes_no_truncate" ON "subject_attributes";--> statement-breakpoint
CREATE TRIGGER "subject_attributes_no_truncate" BEFORE TRUNCATE ON "subject_attributes" FOR EACH STATEMENT EXECUTE FUNCTION "subject_attributes_block_change"();
