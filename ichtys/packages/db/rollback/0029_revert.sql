-- Vuelta atrás de la 0029 (no es una migración: no va en migrations/ ni en el journal).
-- Borra las tres tablas del guardado de «Consulta asistida». Pierde lo guardado en ellas.
-- Solo corresponde si la 0029 se aplicó y NADIE guardó una consulta real todavía (es un prototipo
-- con datos simulados). Se aplica en una sola transacción, con el sí de Santiago.
BEGIN;
DROP TABLE IF EXISTS "consulta_aprobaciones";
DROP TABLE IF EXISTS "consulta_revisiones";
DROP TABLE IF EXISTS "consultas";
COMMIT;
