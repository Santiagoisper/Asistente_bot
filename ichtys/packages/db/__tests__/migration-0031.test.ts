import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Migración 0031: la auditoría no se cambia ni se borra desde la base.
 * Lee el SQL (no hay base real en estas pruebas): vigila que cada cierre exista y que no toque filas.
 */
const read = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8')
const sql = read('migrations/0031_audit_logs_inmutable.sql')
const code = sql.replace(/^\s*--.*$/gm, '')

describe('migración 0031', () => {
  it('no cambia ni borra ninguna fila existente', () => {
    expect(code).not.toMatch(/\bINSERT\s|UPDATE\s+"|DELETE\s+FROM|DROP\s+TABLE|ALTER\s+TABLE/i)
  })

  it('bloquea UPDATE y DELETE fila por fila, y TRUNCATE', () => {
    expect(code).toMatch(/CREATE TRIGGER "audit_logs_no_update_delete" BEFORE UPDATE OR DELETE ON "audit_logs" FOR EACH ROW/)
    expect(code).toMatch(/CREATE TRIGGER "audit_logs_no_truncate" BEFORE TRUNCATE ON "audit_logs" FOR EACH STATEMENT/)
  })

  it('la función corta con error (no devuelve la fila) y dice que es de solo agregar', () => {
    const fn = code.split('CREATE OR REPLACE FUNCTION')[1]!.split('LANGUAGE plpgsql')[0]!
    expect(fn).toMatch(/RAISE EXCEPTION 'audit_logs es de solo agregar/)
    expect(fn).not.toMatch(/RETURN\s+(NEW|OLD)/i)
  })

  it('se puede aplicar dos veces: función con OR REPLACE y triggers con DROP IF EXISTS', () => {
    expect(code).toMatch(/CREATE OR REPLACE FUNCTION/)
    expect(code.match(/DROP TRIGGER IF EXISTS/g)).toHaveLength(2)
  })

  it('declara el límite: el dueño de la base puede apagarlo', () => {
    expect(sql).toMatch(/dueño de la base/)
  })

  it('la vuelta atrás saca los dos triggers y la función, sin tocar filas', () => {
    const rb = read('rollback/0031_revert.sql').replace(/^\s*--.*$/gm, '')
    expect(rb).toMatch(/DROP TRIGGER IF EXISTS "audit_logs_no_update_delete"/)
    expect(rb).toMatch(/DROP TRIGGER IF EXISTS "audit_logs_no_truncate"/)
    expect(rb).toMatch(/DROP FUNCTION IF EXISTS "audit_logs_block_change"/)
    expect(rb).not.toMatch(/\bDELETE\s+FROM|\bUPDATE\s+"|\bTRUNCATE\s+(TABLE\s+)?"/i)
  })
})
