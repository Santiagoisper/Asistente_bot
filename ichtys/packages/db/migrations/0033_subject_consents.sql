-- 0033 — Constancia de lectura y conformidad guardada (diseño v2 aprobado:
-- briefs/TELEFONO-QR-CONSTANCIA-DISENO-v2-20261212.md; R7: término de marco
-- normativo respetado, siempre «constancia de lectura y conformidad»).
-- Aditiva: una tabla nueva, ninguna fila existente cambia. Se puede aplicar antes que el
-- código (nada la usa todavía) y el código anterior sigue andando con ella aplicada. Repetible.
--
-- subject_consents: la copia durable de la constancia que el teléfono envió. El sobre de
-- transporte (phone_link_payloads, D26) se retira una vez y se destruye; esta copia queda
-- para que el médico la vea cuando quiera. El texto y los trazos van cifrados con la clave
-- global de @ichtys/crypto (PHI_ENCRYPTION_KEY); las huellas y los identificadores, no.
--
-- La fila es INMUTABLE: se inserta al recibir la constancia y no se cambia ni se borra más.
-- La inmutabilidad la da el DISPARADOR contra UPDATE, DELETE y TRUNCATE (como la migración
-- 0031); el repo no usa un rol restringido a INSERT/SELECT. Si algún día hace falta dejar
-- una constancia sin efecto, se agrega una fila nueva de anulación; la original no se toca
-- (si existe esa anulación lo decide Calidad; ver el diseño, punto 5).
-- Límite honesto: el dueño de la base (o un superusuario) puede apagar el trigger. Esto frena
-- errores y cambios desde la app o desde un acceso común; no es una defensa contra quien
-- administra la base.
CREATE TABLE IF NOT EXISTS "subject_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"study_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"phone_link_id" uuid NOT NULL,
	"consent_text_version" text NOT NULL,
	"consent_text_sha256" text NOT NULL,
	"consent_text_snapshot_encrypted" text NOT NULL,
	"strokes_encrypted" text NOT NULL,
	"payload_sha256" text NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone NOT NULL
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "subject_consents" ADD CONSTRAINT "subject_consents_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "subject_consents" ADD CONSTRAINT "subject_consents_study_id_fk" FOREIGN KEY ("study_id") REFERENCES "studies"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "subject_consents" ADD CONSTRAINT "subject_consents_subject_id_fk" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "subject_consents" ADD CONSTRAINT "subject_consents_phone_link_id_fk" FOREIGN KEY ("phone_link_id") REFERENCES "phone_links"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "subject_consents_org_subject_idx" ON "subject_consents" USING btree ("organization_id","subject_id");--> statement-breakpoint
CREATE OR REPLACE FUNCTION "subject_consents_block_change"() RETURNS trigger AS $$
BEGIN
	RAISE EXCEPTION 'subject_consents es de solo agregar: no se puede % filas', lower(TG_OP)
		USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS "subject_consents_no_update_delete" ON "subject_consents";--> statement-breakpoint
CREATE TRIGGER "subject_consents_no_update_delete" BEFORE UPDATE OR DELETE ON "subject_consents" FOR EACH ROW EXECUTE FUNCTION "subject_consents_block_change"();--> statement-breakpoint
DROP TRIGGER IF EXISTS "subject_consents_no_truncate" ON "subject_consents";--> statement-breakpoint
CREATE TRIGGER "subject_consents_no_truncate" BEFORE TRUNCATE ON "subject_consents" FOR EACH STATEMENT EXECUTE FUNCTION "subject_consents_block_change"();
