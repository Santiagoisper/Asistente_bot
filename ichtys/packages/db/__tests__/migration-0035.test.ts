import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** Migración 0035: delegaciones del equipo (study_delegations), de solo agregar. Lee el SQL: no hay base real aquí. */
const read = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8')
const sql = read('migrations/0035_study_delegations.sql')
const code = sql.replace(/^\s*--.*$/gm, '')

describe('migración 0035', () => {
  it('es aditiva: tabla nueva y nada más', () => {
    expect(code).toMatch(/CREATE TABLE IF NOT EXISTS "study_delegations"/)
    expect(code).not.toMatch(/\bINSERT\s|UPDATE\s+"|DELETE\s+FROM|DROP\s+TABLE|ALTER\s+TABLE\s+"(?!study_delegations)/i)
  })
  it('bloquea UPDATE, DELETE y TRUNCATE', () => {
    expect(code).toMatch(/CREATE TRIGGER "study_delegations_no_update_delete" BEFORE UPDATE OR DELETE ON "study_delegations" FOR EACH ROW/)
    expect(code).toMatch(/CREATE TRIGGER "study_delegations_no_truncate" BEFORE TRUNCATE ON "study_delegations" FOR EACH STATEMENT/)
    const fn = code.split('CREATE OR REPLACE FUNCTION')[1]!.split('LANGUAGE plpgsql')[0]!
    expect(fn).toMatch(/RAISE EXCEPTION 'study_delegations es de solo agregar/)
    expect(fn).not.toMatch(/RETURN\s+(NEW|OLD)/i)
  })
  it('obliga la forma de cada fila y listas cerradas', () => {
    expect(code).toMatch(/"kind" = 'granted' AND "study_role" IS NOT NULL AND "tasks" IS NOT NULL AND "valid_from" IS NOT NULL AND "origin" IS NOT NULL AND "revokes_id" IS NULL/)
    expect(code).toMatch(/"kind" = 'revoked' AND "revokes_id" IS NOT NULL AND "study_role" IS NULL/)
    expect(code).toMatch(/"study_role" IN \('pi', 'sub_i', 'coordinacion', 'otro'\)/)
    expect(code).toMatch(/"origin" IN \('alphi', 'espejo_crf'\)/)
    expect(code).toMatch(/cardinality\("tasks"\) > 0/)
    expect(code).toMatch(/"valid_until" >= "valid_from"/)
  })
  it('una delegación se revoca una sola vez', () => {
    expect(code).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS "study_delegations_one_revoke_idx"[^;]*WHERE "revokes_id" IS NOT NULL/)
  })
  it('se puede aplicar dos veces y tiene vuelta atrás', () => {
    expect(code).toMatch(/CREATE OR REPLACE FUNCTION/)
    expect(code.match(/DROP TRIGGER IF EXISTS/g)).toHaveLength(2)
    const rb = read('rollback/0035_revert.sql').replace(/^\s*--.*$/gm, '')
    expect(rb).toMatch(/DROP TABLE IF EXISTS "study_delegations"/)
    expect(rb).not.toMatch(/UPDATE\s+"|DELETE\s+FROM|\bINSERT\s/i)
  })
  it('R7: no usa el término vetado', () => {
    expect(`${sql}\n${read('rollback/0035_revert.sql')}`).not.toMatch(new RegExp('fir' + 'ma', 'i'))
  })
})
