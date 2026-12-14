-- Vuelta atrás de la 0036: saca el médico asignado de los turnos.
-- Se pierde quién atendía cada turno; si ya hay turnos asignados, se respalda antes.
DROP INDEX IF EXISTS "agenda_items_assigned_idx";
ALTER TABLE "agenda_items" DROP CONSTRAINT IF EXISTS "agenda_items_override_needs_assignee_check";
ALTER TABLE "agenda_items" DROP CONSTRAINT IF EXISTS "agenda_items_assigned_override_reason_check";
ALTER TABLE "agenda_items" DROP COLUMN IF EXISTS "assigned_override_reason";
ALTER TABLE "agenda_items" DROP COLUMN IF EXISTS "assigned_user_id";
