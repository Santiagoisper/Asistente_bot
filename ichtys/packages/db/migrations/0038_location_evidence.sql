-- 0038 — Evidencia de presencialidad por ubicación (solo evidencia, NUNCA bloqueo).
-- Tabla nueva aditiva: ninguna fila existente cambia; se puede aplicar antes que el código y el
-- código anterior sigue andando con ella. Repetible.
--
-- Se registra en dos momentos: al dar la constancia de conformidad (paciente) y al iniciar la
-- grabación del dictado (médico). Cada fila trae O una posición (latitud, longitud y precisión,
-- cifradas por la aplicación con la clave de datos clínicos, sufijo _encrypted, regla R5) O un
-- motivo de ausencia de lista cerrada ('denied' | 'no_signal' | 'unsupported'): el CHECK de abajo
-- exige una de las dos, jamás ambas ni ninguna. La ausencia nunca se lee como «no presencial».
-- taken_at es la hora del SERVIDOR que recibe, no la del teléfono. En claro solo identificadores,
-- el momento (lista cerrada) y el motivo (lista cerrada).
CREATE TABLE IF NOT EXISTS "location_evidence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"study_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"moment" text NOT NULL,
	"link_id" uuid,
	"latitude_encrypted" text,
	"longitude_encrypted" text,
	"accuracy_m_encrypted" text,
	"missing_reason" text,
	"taken_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "location_evidence_moment_check" CHECK ("moment" IN ('consent', 'recording')),
	CONSTRAINT "location_evidence_missing_reason_check" CHECK ("missing_reason" IN ('denied', 'no_signal', 'unsupported')),
	CONSTRAINT "location_evidence_position_or_reason" CHECK (("latitude_encrypted" IS NOT NULL AND "longitude_encrypted" IS NOT NULL) OR "missing_reason" IS NOT NULL),
	CONSTRAINT "location_evidence_not_both" CHECK (NOT ("latitude_encrypted" IS NOT NULL AND "missing_reason" IS NOT NULL))
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "location_evidence" ADD CONSTRAINT "location_evidence_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "location_evidence" ADD CONSTRAINT "location_evidence_study_id_fk" FOREIGN KEY ("study_id") REFERENCES "studies"("id") ON DELETE cascade;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "location_evidence" ADD CONSTRAINT "location_evidence_subject_id_fk" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE cascade;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "location_evidence" ADD CONSTRAINT "location_evidence_link_id_fk" FOREIGN KEY ("link_id") REFERENCES "phone_links"("id") ON DELETE set null;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "location_evidence_subject_moment_idx" ON "location_evidence" USING btree ("subject_id", "moment", "taken_at" DESC);
