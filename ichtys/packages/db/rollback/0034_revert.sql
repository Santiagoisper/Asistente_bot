-- Vuelta atrás de la 0034: saca la tabla del registro de visitas y su función.
-- Solo se usa si nada la escribió todavía; si ya hay registros, se respalda antes.
DROP TABLE IF EXISTS "subject_visits";
DROP FUNCTION IF EXISTS "subject_visits_block_change"();
