-- Vuelta atrás de la 0035: saca la tabla de delegaciones y su función.
-- Solo se usa si nada la escribió todavía; si ya hay registros, se respalda antes.
DROP TABLE IF EXISTS "study_delegations";
DROP FUNCTION IF EXISTS "study_delegations_block_change"();
