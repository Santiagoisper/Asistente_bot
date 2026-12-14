import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** Migración 0036: médico asignado a un turno (agenda_items), solo agrega. Lee el SQL: no hay base real aquí. */
const read = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8')
const sql = read('migrations/0036_agenda_assigned_user.sql')
const code = sql.replace(/^\s*--(?!>).*$/gm, '')

describe('migración 0036', () => {
  it('es aditiva: dos columnas, dos listas cerradas y un índice, sobre agenda_items', () => {
    expect(code).toMatch(/ALTER TABLE "agenda_items" ADD COLUMN IF NOT EXISTS "assigned_user_id" text;/)
    expect(code).toMatch(/ALTER TABLE "agenda_items" ADD COLUMN IF NOT EXISTS "assigned_override_reason" text;/)
    expect(code).toMatch(/CREATE INDEX IF NOT EXISTS "agenda_items_assigned_idx" ON "agenda_items" \("organization_id", "study_id", "assigned_user_id", "starts_at"\)/)
    expect(code).not.toMatch(/\bINSERT\s|UPDATE\s+"|DELETE\s+FROM|DROP\s|TRUNCATE|RENAME/i)
    for (const match of code.matchAll(/ALTER TABLE "([a-z_]+)"/g)) expect(match[1]).toBe('agenda_items')
  })
  it('las columnas aceptan vacío, sin valor por defecto: los turnos de hoy no cambian', () => {
    const adds = code.split('\n').filter((line) => line.includes('ADD COLUMN'))
    expect(adds).toHaveLength(2)
    for (const line of adds) expect(line).not.toMatch(/NOT NULL|DEFAULT/i)
  })
  it('el motivo sale de una lista cerrada y no existe sin médico', () => {
    expect(code).toMatch(/"assigned_override_reason" IN \('sin_delegacion_cargada', 'urgencia', 'cobertura_temporal'\)/)
    expect(code).toMatch(/"assigned_override_reason" IS NULL OR "assigned_user_id" IS NOT NULL/)
  })
  it('se puede aplicar dos veces y tiene vuelta atrás', () => {
    expect(code.match(/EXCEPTION WHEN duplicate_object THEN NULL/g)).toHaveLength(2)
    const rb = read('rollback/0036_revert.sql').replace(/^\s*--.*$/gm, '')
    expect(rb).toMatch(/DROP COLUMN IF EXISTS "assigned_user_id"/)
    expect(rb).toMatch(/DROP COLUMN IF EXISTS "assigned_override_reason"/)
    expect(rb).toMatch(/DROP INDEX IF EXISTS "agenda_items_assigned_idx"/)
    expect(rb).not.toMatch(/UPDATE\s+"|DELETE\s+FROM|\bINSERT\s|DROP TABLE/i)
  })
  it('R7: no usa el término vetado', () => {
    expect(`${sql}\n${read('rollback/0036_revert.sql')}`).not.toMatch(new RegExp('fir' + 'ma', 'i'))
  })
})
