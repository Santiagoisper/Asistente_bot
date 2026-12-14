-- 0036: médico asignado a un turno de la agenda. Solo agrega: dos columnas que aceptan vacío, sin valor
-- por defecto y sin rellenar nada (los turnos de hoy quedan sin médico asignado), listas cerradas y un índice.
-- Se puede aplicar dos veces. Vuelta atrás: packages/db/rollback/0036_revert.sql.
ALTER TABLE "agenda_items" ADD COLUMN IF NOT EXISTS "assigned_user_id" text;
--> statement-breakpoint
ALTER TABLE "agenda_items" ADD COLUMN IF NOT EXISTS "assigned_override_reason" text;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "agenda_items" ADD CONSTRAINT "agenda_items_assigned_override_reason_check"
    CHECK ("assigned_override_reason" IS NULL OR "assigned_override_reason" IN ('sin_delegacion_cargada', 'urgencia', 'cobertura_temporal'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "agenda_items" ADD CONSTRAINT "agenda_items_override_needs_assignee_check"
    CHECK ("assigned_override_reason" IS NULL OR "assigned_user_id" IS NOT NULL);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agenda_items_assigned_idx" ON "agenda_items" ("organization_id", "study_id", "assigned_user_id", "starts_at");
