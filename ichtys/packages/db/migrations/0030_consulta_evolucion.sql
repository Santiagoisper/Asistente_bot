-- 0030 — Consulta asistida: significado del registro de aprobación y vínculo con la evolución clínica
-- (docs/decisions/consulta-marco-legal.md). PROTOTIPO.
-- Aditiva: una columna con valor por defecto y una tabla nueva; ninguna fila existente cambia.
-- Se puede aplicar antes que el código y el código anterior sigue andando con ella aplicada.
ALTER TABLE "consulta_aprobaciones" ADD COLUMN IF NOT EXISTS "meaning" text DEFAULT 'aprobacion_responsable' NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "consulta_aprobaciones" ADD CONSTRAINT "consulta_aprobaciones_meaning_chk" CHECK ("meaning" IN ('aprobacion_responsable'));
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "consulta_evoluciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"study_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"consulta_id" uuid NOT NULL,
	"evolution_id" uuid NOT NULL,
	"revision_hash" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "consulta_evoluciones" ADD CONSTRAINT "consulta_evoluciones_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "consulta_evoluciones" ADD CONSTRAINT "consulta_evoluciones_study_id_fk" FOREIGN KEY ("study_id") REFERENCES "studies"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "consulta_evoluciones" ADD CONSTRAINT "consulta_evoluciones_subject_id_fk" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "consulta_evoluciones" ADD CONSTRAINT "consulta_evoluciones_consulta_id_fk" FOREIGN KEY ("consulta_id") REFERENCES "consultas"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "consulta_evoluciones" ADD CONSTRAINT "consulta_evoluciones_evolution_id_fk" FOREIGN KEY ("evolution_id") REFERENCES "clinical_evolutions"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "consulta_evoluciones_consulta_uniq" ON "consulta_evoluciones" USING btree ("consulta_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "consulta_evoluciones_evolucion_uniq" ON "consulta_evoluciones" USING btree ("evolution_id");
