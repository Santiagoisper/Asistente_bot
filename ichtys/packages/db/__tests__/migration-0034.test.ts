import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Migración 0034: el registro de visitas (subject_visits) es de solo agregar. Lee el SQL (no hay
 * base real en estas pruebas): vigila que cada cierre exista y que no toque filas existentes.
 */
const read = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8')
const sql = read('migrations/0034_subject_visits.sql')
const code = sql.replace(/^\s*--.*$/gm, '')

describe('migración 0034', () => {
  it('es aditiva: tabla nueva y nada más', () => {
    expect(code).toMatch(/CREATE TABLE IF NOT EXISTS "subject_visits"/)
    expect(code).not.toMatch(/\bINSERT\s|UPDATE\s+"|DELETE\s+FROM|DROP\s+TABLE|ALTER\s+TABLE\s+"(?!subject_visits)/i)
  })

  it('bloquea UPDATE, DELETE y TRUNCATE con los dos disparadores', () => {
    expect(code).toMatch(/CREATE TRIGGER "subject_visits_no_update_delete" BEFORE UPDATE OR DELETE ON "subject_visits" FOR EACH ROW/)
    expect(code).toMatch(/CREATE TRIGGER "subject_visits_no_truncate" BEFORE TRUNCATE ON "subject_visits" FOR EACH STATEMENT/)
    const fn = code.split('CREATE OR REPLACE FUNCTION')[1]!.split('LANGUAGE plpgsql')[0]!
    expect(fn).toMatch(/RAISE EXCEPTION 'subject_visits es de solo agregar/)
    expect(fn).not.toMatch(/RETURN\s+(NEW|OLD)/i)
  })

  it('obliga la forma de cada fila: completed con fecha, voided con anulado y motivo', () => {
    expect(code).toMatch(/CHECK \("kind" IN \('completed', 'voided'\)\)/)
    expect(code).toMatch(/"kind" = 'completed' AND "occurred_on" IS NOT NULL AND "voids_id" IS NULL/)
    expect(code).toMatch(/"kind" = 'voided' AND "voids_id" IS NOT NULL AND "reason_encrypted" IS NOT NULL/)
  })

  it('un registro se anula una sola vez (índice único parcial)', () => {
    expect(code).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS "subject_visits_one_void_idx"[^;]*WHERE "voids_id" IS NOT NULL/)
  })

  it('se puede aplicar dos veces', () => {
    expect(code).toMatch(/CREATE OR REPLACE FUNCTION/)
    expect(code.match(/DROP TRIGGER IF EXISTS/g)).toHaveLength(2)
  })

  it('la vuelta atrás saca solo la tabla y la función', () => {
    const rb = read('rollback/0034_revert.sql').replace(/^\s*--.*$/gm, '')
    expect(rb).toMatch(/DROP TABLE IF EXISTS "subject_visits"/)
    expect(rb).toMatch(/DROP FUNCTION IF EXISTS "subject_visits_block_change"/)
    expect(rb).not.toMatch(/UPDATE\s+"|DELETE\s+FROM|\bINSERT\s/i)
  })

  it('R7: no usa el término vetado', () => {
    const vetada = new RegExp('fir' + 'ma', 'i')
    expect(`${sql}\n${read('rollback/0034_revert.sql')}`).not.toMatch(vetada)
  })
})
