import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import { consultaAprobaciones, consultaEvoluciones } from '../schema/consultas'

/**
 * Migración 0030: significado de la firma y vínculo consulta→evolución
 * (docs/decisions/consulta-marco-legal.md). Aditiva, repetible, sin texto clínico en claro.
 */
const read = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8')
const sql = read('migrations/0030_consulta_evolucion.sql')
const statementsOf = (text: string) =>
  text
    .split('--> statement-breakpoint')
    .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
    .filter(Boolean)
const names = (table: Parameters<typeof getTableConfig>[0]) => getTableConfig(table).columns.map((c) => c.name)

describe('migración 0030', () => {
  it('no borra ni cambia nada que exista', () => {
    expect(sql).not.toMatch(/DROP\s|DELETE\s+FROM|TRUNCATE|UPDATE\s|ALTER\s+COLUMN|RENAME\s/i)
  })

  it('se puede aplicar dos veces sin error', () => {
    for (const statement of statementsOf(sql)) {
      expect(statement).toMatch(/IF NOT EXISTS|^DO \$\$ BEGIN[\s\S]*EXCEPTION WHEN duplicate_object THEN null; END \$\$;$/)
    }
  })

  it('agrega solo la columna meaning, con valor por defecto, y una tabla', () => {
    expect([...sql.matchAll(/ALTER TABLE "(\w+)" ADD COLUMN IF NOT EXISTS "(\w+)"[^;]*DEFAULT '(\w+)' NOT NULL/g)].map((m) => m.slice(1))).toEqual([['consulta_aprobaciones', 'meaning', 'aprobacion_responsable']])
    expect([...sql.matchAll(/CREATE TABLE IF NOT EXISTS "(\w+)"/g)].map((m) => m[1])).toEqual(['consulta_evoluciones'])
  })

  it('el significado es una lista cerrada también en la base (CHECK), no solo en el servidor', () => {
    expect(sql).toMatch(/ADD CONSTRAINT "consulta_aprobaciones_meaning_chk" CHECK \("meaning" IN \('aprobacion_responsable'\)\)/)
  })

  it('cada columna del vínculo está en el SQL, y al revés', () => {
    const block = sql.split('CREATE TABLE IF NOT EXISTS "consulta_evoluciones"')[1]!.split(');')[0]!
    expect([...block.matchAll(/^\t"(\w+)"/gm)].map((m) => m[1]).sort()).toEqual([...names(consultaEvoluciones)].sort())
    expect(names(consultaAprobaciones)).toContain('meaning')
  })

  it('el vínculo no guarda texto: solo ids y la huella de la revisión', () => {
    expect(names(consultaEvoluciones).join(' ')).not.toMatch(/content|texto|embedding|huella|voice/i)
  })

  it('una consulta tiene una sola evolución y una evolución viene de una sola consulta', () => {
    expect(sql).toMatch(/UNIQUE INDEX IF NOT EXISTS "consulta_evoluciones_consulta_uniq"[^;]*"consulta_id"/)
    expect(sql).toMatch(/UNIQUE INDEX IF NOT EXISTS "consulta_evoluciones_evolucion_uniq"[^;]*"evolution_id"/)
  })

  it('está en el registro, como la 30, después de la 29 y con fecha posterior', () => {
    const journal = JSON.parse(read('migrations/meta/_journal.json')) as { entries: Array<{ idx: number; tag: string; when: number }> }
    const e30 = journal.entries.find((e) => e.idx === 30)!
    const e29 = journal.entries.find((e) => e.idx === 29)!
    expect(e30.tag).toBe('0030_consulta_evolucion')
    expect(e30.when).toBeGreaterThan(e29.when)
  })

  it('la vuelta atrás borra el vínculo y la columna, en transacción, sin tocar evoluciones', () => {
    const revert = read('rollback/0030_revert.sql')
    expect([...revert.matchAll(/DROP TABLE IF EXISTS "(\w+)"/g)].map((m) => m[1])).toEqual(['consulta_evoluciones'])
    expect(revert).toMatch(/DROP COLUMN IF EXISTS "meaning"/)
    expect(revert).not.toMatch(/clinical_evolutions"/)
    expect(revert).toMatch(/BEGIN;[\s\S]*COMMIT;/)
  })
})
