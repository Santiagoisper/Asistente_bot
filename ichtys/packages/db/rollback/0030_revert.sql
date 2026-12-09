-- Vuelta atrás de la 0030 (no es una migración: no va en migrations/ ni en el journal).
-- Borra el vínculo consulta→evolución y la columna `meaning`. Las evoluciones ya creadas NO se
-- tocan (viven en clinical_evolutions); solo se pierde el vínculo con su consulta de origen.
-- Se aplica en una sola transacción, con el sí de Santiago, y antes de la vuelta atrás de la 0029.
BEGIN;
DROP TABLE IF EXISTS "consulta_evoluciones";
ALTER TABLE "consulta_aprobaciones" DROP COLUMN IF EXISTS "meaning";
COMMIT;
