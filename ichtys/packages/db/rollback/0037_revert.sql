-- Vuelta atrás de la 0037: saca la tabla de datos del sujeto y su función.
-- Solo se usa si nada la escribió todavía; si ya hay registros, se respalda antes.
DROP TABLE IF EXISTS "subject_attributes";
DROP FUNCTION IF EXISTS "subject_attributes_block_change"();
