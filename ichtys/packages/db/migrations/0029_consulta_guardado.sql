-- 0029 — Consulta asistida: guardado y aprobación (docs/decisions/consulta-guardado.md). PROTOTIPO.
-- Aditiva: tres tablas nuevas, ninguna fila existente cambia. Se puede aplicar antes que el código
-- (nada la usa todavía) y el código anterior sigue andando con ella aplicada.
-- Solo se agrega: estas tablas no se modifican ni se vacían. Una edición es una revisión nueva
-- encadenada por hash; la aprobación nombra el hash exacto que se aprobó. Sin huella de voz.
CREATE TABLE IF NOT EXISTS "consultas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"study_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"content_encrypted" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "consultas" ADD CONSTRAINT "consultas_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "consultas" ADD CONSTRAINT "consultas_study_id_fk" FOREIGN KEY ("study_id") REFERENCES "studies"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "consultas" ADD CONSTRAINT "consultas_subject_id_fk" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "consulta_revisiones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"study_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"consulta_id" uuid NOT NULL,
	"numero" integer NOT NULL,
	"hash" text NOT NULL,
	"hash_previo" text DEFAULT '' NOT NULL,
	"revision_encrypted" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "consulta_revisiones" ADD CONSTRAINT "consulta_revisiones_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "consulta_revisiones" ADD CONSTRAINT "consulta_revisiones_study_id_fk" FOREIGN KEY ("study_id") REFERENCES "studies"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "consulta_revisiones" ADD CONSTRAINT "consulta_revisiones_subject_id_fk" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "consulta_revisiones" ADD CONSTRAINT "consulta_revisiones_consulta_id_fk" FOREIGN KEY ("consulta_id") REFERENCES "consultas"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "consulta_aprobaciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"study_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"consulta_id" uuid NOT NULL,
	"revision_hash" text NOT NULL,
	"avisos_confirmados" text DEFAULT '' NOT NULL,
	"approved_by" text NOT NULL,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "consulta_aprobaciones" ADD CONSTRAINT "consulta_aprobaciones_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "consulta_aprobaciones" ADD CONSTRAINT "consulta_aprobaciones_study_id_fk" FOREIGN KEY ("study_id") REFERENCES "studies"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "consulta_aprobaciones" ADD CONSTRAINT "consulta_aprobaciones_subject_id_fk" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "consulta_aprobaciones" ADD CONSTRAINT "consulta_aprobaciones_consulta_id_fk" FOREIGN KEY ("consulta_id") REFERENCES "consultas"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consultas_org_subject_idx" ON "consultas" USING btree ("organization_id","subject_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "consulta_revisiones_numero_uniq" ON "consulta_revisiones" USING btree ("consulta_id","numero");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "consulta_revisiones_previo_uniq" ON "consulta_revisiones" USING btree ("consulta_id","hash_previo");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "consulta_aprobaciones_consulta_uniq" ON "consulta_aprobaciones" USING btree ("consulta_id");
