-- 0032 — Teléfono como micrófono y consentimiento por QR (docs/decisions/telefono-como-microfono-y-consentimiento.md, D26).
-- Aditiva: dos tablas nuevas, ninguna fila existente cambia. Se puede aplicar antes que el
-- código (nada la usa todavía) y el código anterior sigue andando con ella aplicada.
--
-- Lo que se agrega:
-- - phone_links: el enlace de un teléfono con la computadora del consultorio. El token del
--   QR es la única llave del teléfono, así que en la base vive SOLO su hash SHA-256; el
--   token en claro viaja una vez, en la respuesta de quien crea el enlace. Vence en minutos.
-- - phone_link_payloads: lo que envió el teléfono, cifrado con @ichtys/crypto (R5), un solo
--   envío por enlace (link_id único) y vencimiento corto (D26): la computadora lo retira en
--   el momento o se pierde. No es archivo de historia clínica: es un sobre de mano en mano.
--
-- Sin huella de voz, sin transcripción, sin contenido en claro. La fila del enlace queda como
-- constancia del evento (quién lo creó, para qué, cuándo venció); el contenido se destruye al
-- retirarlo o al vencer.
CREATE TABLE IF NOT EXISTS "phone_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"study_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"token_hash" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"consent_text_sha256" text,
	"consent_version" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "phone_links" ADD CONSTRAINT "phone_links_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "phone_links" ADD CONSTRAINT "phone_links_study_id_fk" FOREIGN KEY ("study_id") REFERENCES "studies"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "phone_links" ADD CONSTRAINT "phone_links_subject_id_fk" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "phone_links_token_hash_uniq" ON "phone_links" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "phone_links_org_subject_idx" ON "phone_links" USING btree ("organization_id","subject_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "phone_links_expires_idx" ON "phone_links" USING btree ("expires_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "phone_link_payloads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"link_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"mime" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"content_encrypted" text,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "phone_link_payloads" ADD CONSTRAINT "phone_link_payloads_link_id_fk" FOREIGN KEY ("link_id") REFERENCES "phone_links"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "phone_link_payloads_link_id_uniq" ON "phone_link_payloads" USING btree ("link_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "phone_link_payloads_expires_idx" ON "phone_link_payloads" USING btree ("expires_at");
