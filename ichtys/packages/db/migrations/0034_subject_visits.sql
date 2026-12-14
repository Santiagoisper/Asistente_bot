-- 0034 — Registro de visitas del paciente (Visitas, fase 2). Qué visita del cronograma del
-- protocolo ya hizo cada sujeto, con fecha, quién lo registró y el motivo cuando se anula.
-- Aditiva: una tabla nueva, ninguna fila existente cambia. Se puede aplicar antes que el
-- código (nada la usa todavía) y el código anterior sigue andando con ella aplicada. Repetible.
--
-- subject_visits es de SOLO AGREGAR: cada fila es un hecho («visita realizada» o «anulación de
-- un registro»). Para deshacer un registro se agrega una fila 'voided' que apunta a la original
-- (voids_id); la original no se toca. Una visita cuenta como realizada si tiene una fila
-- 'completed' sin ninguna 'voided' que la anule. La regla «una visita no se repite» la aplica
-- la app dentro de una transacción; el índice único de abajo cubre solo que un registro se
-- anule una vez. La inmutabilidad la dan los disparadores (como en la 0031 y la 0033).
-- Límite honesto: el dueño de la base puede apagar los disparadores; esto frena errores y
-- cambios desde la app o un acceso común, no a quien administra la base.
-- El motivo (texto libre) va cifrado con la clave global de @ichtys/crypto; no debe llevar
-- datos del paciente.
CREATE TABLE IF NOT EXISTS "subject_visits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"study_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"visit_name" text NOT NULL,
	"visit_order" integer,
	"occurred_on" date,
	"agenda_item_id" uuid,
	"voids_id" uuid,
	"reason_encrypted" text,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subject_visits_kind_check" CHECK ("kind" IN ('completed', 'voided')),
	CONSTRAINT "subject_visits_shape_check" CHECK (
		("kind" = 'completed' AND "occurred_on" IS NOT NULL AND "voids_id" IS NULL)
		OR ("kind" = 'voided' AND "voids_id" IS NOT NULL AND "reason_encrypted" IS NOT NULL)
	)
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "subject_visits" ADD CONSTRAINT "subject_visits_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "subject_visits" ADD CONSTRAINT "subject_visits_study_id_fk" FOREIGN KEY ("study_id") REFERENCES "studies"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "subject_visits" ADD CONSTRAINT "subject_visits_subject_id_fk" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "subject_visits" ADD CONSTRAINT "subject_visits_agenda_item_id_fk" FOREIGN KEY ("agenda_item_id") REFERENCES "agenda_items"("id") ON DELETE set null;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "subject_visits" ADD CONSTRAINT "subject_visits_voids_id_fk" FOREIGN KEY ("voids_id") REFERENCES "subject_visits"("id") ON DELETE restrict;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "subject_visits_org_subject_idx" ON "subject_visits" USING btree ("organization_id","subject_id","recorded_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "subject_visits_one_void_idx" ON "subject_visits" USING btree ("voids_id") WHERE "voids_id" IS NOT NULL;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "subject_visits_block_change"() RETURNS trigger AS $$
BEGIN
	RAISE EXCEPTION 'subject_visits es de solo agregar: no se puede % filas', lower(TG_OP)
		USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS "subject_visits_no_update_delete" ON "subject_visits";--> statement-breakpoint
CREATE TRIGGER "subject_visits_no_update_delete" BEFORE UPDATE OR DELETE ON "subject_visits" FOR EACH ROW EXECUTE FUNCTION "subject_visits_block_change"();--> statement-breakpoint
DROP TRIGGER IF EXISTS "subject_visits_no_truncate" ON "subject_visits";--> statement-breakpoint
CREATE TRIGGER "subject_visits_no_truncate" BEFORE TRUNCATE ON "subject_visits" FOR EACH STATEMENT EXECUTE FUNCTION "subject_visits_block_change"();
