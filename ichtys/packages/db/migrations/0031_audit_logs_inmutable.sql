-- 0031 — La auditoría deja de poder cambiarse o borrarse desde la base.
-- Hasta hoy `audit_logs` era «append-only» solo por comentario: nada lo hacía cumplir.
-- Aditiva: no toca ninguna fila existente. El código de la app solo inserta en esta tabla, así que
-- sigue andando igual. Se puede aplicar antes o después del código. Repetible.
-- Límite honesto: el dueño de la base (o un superusuario) puede apagar el trigger. Esto frena
-- errores y cambios desde la app o desde un acceso común; no es una defensa contra quien administra la base.
CREATE OR REPLACE FUNCTION "audit_logs_block_change"() RETURNS trigger AS $$
BEGIN
	RAISE EXCEPTION 'audit_logs es de solo agregar: no se puede % filas', lower(TG_OP)
		USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS "audit_logs_no_update_delete" ON "audit_logs";--> statement-breakpoint
CREATE TRIGGER "audit_logs_no_update_delete" BEFORE UPDATE OR DELETE ON "audit_logs" FOR EACH ROW EXECUTE FUNCTION "audit_logs_block_change"();--> statement-breakpoint
DROP TRIGGER IF EXISTS "audit_logs_no_truncate" ON "audit_logs";--> statement-breakpoint
CREATE TRIGGER "audit_logs_no_truncate" BEFORE TRUNCATE ON "audit_logs" FOR EACH STATEMENT EXECUTE FUNCTION "audit_logs_block_change"();
