-- Vuelta atrás de la 0038: saca la tabla de evidencia de ubicación.
-- Solo se usa si se decide descartar la evidencia; si ya hay registros, se respalda antes
-- (la posición va cifrada con la clave de datos clínicos: el respaldo hereda ese cuidado).
DROP TABLE IF EXISTS "location_evidence";
