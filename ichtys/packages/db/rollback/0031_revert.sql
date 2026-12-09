-- Vuelta atrás de la 0031 (no es una migración: no va en migrations/ ni en el journal).
-- Saca los triggers y la función; no cambia ninguna fila. Se aplica con el sí de Santiago.
BEGIN;
DROP TRIGGER IF EXISTS "audit_logs_no_update_delete" ON "audit_logs";
DROP TRIGGER IF EXISTS "audit_logs_no_truncate" ON "audit_logs";
DROP FUNCTION IF EXISTS "audit_logs_block_change"();
COMMIT;
