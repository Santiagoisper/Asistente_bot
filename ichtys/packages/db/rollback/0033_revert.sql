-- 0033 (vuelta atrás) — saca la tabla de constancias guardadas y su función de bloqueo.
-- Borra filas de subject_consents (tabla nueva; en producción solo se aplica con el «sí» de
-- Santiago y antes de guardar ninguna constancia real). Los triggers caen con la tabla.
DROP TABLE IF EXISTS "subject_consents";--> statement-breakpoint
DROP FUNCTION IF EXISTS "subject_consents_block_change"();
