import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import { consultaAprobaciones, consultaRevisiones, consultas } from '../schema/consultas'

/**
 * Migración 0029: guardado de «Consulta asistida» (docs/decisions/consulta-guardado.md).
 * Aditiva, repetible, sin huella de voz, y con las filas únicas que sostienen la cadena.
 */
const read = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8')
const FILE = 'migrations/0029_consulta_guardado.sql'
const sql = read(FILE)
const statementsOf = (text: string) =>
  text
    .split('--> statement-breakpoint')
    .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
    .filter(Boolean)
const names = (table: Parameters<typeof getTableConfig>[0]) => getTableConfig(table).columns.map((c) => c.name)

describe('migración 0029', () => {
  it('no borra ni cambia nada que exista', () => {
    expect(sql).not.toMatch(/DROP\s|DELETE\s+FROM|TRUNCATE|UPDATE\s|ALTER\s+COLUMN|RENAME\s/i)
  })

  it('se puede aplicar dos veces sin error', () => {
    for (const statement of statementsOf(sql)) {
      expect(statement).toMatch(/IF NOT EXISTS|^DO \$\$ BEGIN[\s\S]*EXCEPTION WHEN duplicate_object THEN null; END \$\$;$/)
    }
  })

  it('crea exactamente las tres tablas del esquema', () => {
    expect([...sql.matchAll(/CREATE TABLE IF NOT EXISTS "(\w+)"/g)].map((m) => m[1]).sort()).toEqual(['consulta_aprobaciones', 'consulta_revisiones', 'consultas'])
  })

  it('cada columna del esquema está en el SQL, y al revés', () => {
    for (const [table, name] of [[consultas, 'consultas'], [consultaRevisiones, 'consulta_revisiones'], [consultaAprobaciones, 'consulta_aprobaciones']] as const) {
      const block = sql.split(`CREATE TABLE IF NOT EXISTS "${name}"`)[1]!.split(');')[0]!
      const inSql = [...block.matchAll(/^\t"(\w+)"/gm)].map((m) => m[1]).sort()
      // `meaning` llegó en la 0030 (su prueba vigila el resto): acá se compara lo que creó la 0029.
      expect(inSql).toEqual(names(table).filter((column) => column !== 'meaning').sort())
    }
  })

  it('no hay ninguna columna de huella de voz ni de similitud', () => {
    for (const table of [consultas, consultaRevisiones, consultaAprobaciones]) {
      expect(names(table).join(' ')).not.toMatch(/embedding|huella|similitud|voice/i)
    }
    expect(sql).not.toMatch(/embedding|similitud/i)
  })

  it('las filas únicas sostienen la cadena: una por número, una por hash previo y una aprobación por consulta', () => {
    expect(sql).toMatch(/UNIQUE INDEX IF NOT EXISTS "consulta_revisiones_numero_uniq"[^;]*"consulta_id","numero"/)
    expect(sql).toMatch(/UNIQUE INDEX IF NOT EXISTS "consulta_revisiones_previo_uniq"[^;]*"consulta_id","hash_previo"/)
    expect(sql).toMatch(/UNIQUE INDEX IF NOT EXISTS "consulta_aprobaciones_consulta_uniq"[^;]*"consulta_id"/)
  })

  it('lo clínico va cifrado: los tramos y la revisión no tienen columna en claro', () => {
    expect(names(consultas)).toContain('content_encrypted')
    expect(names(consultaRevisiones)).toContain('revision_encrypted')
    expect(names(consultas)).not.toContain('content')
    expect(names(consultaRevisiones)).not.toContain('revision')
  })

  it('está en el registro, como la 29, después de la 28 y con fecha posterior', () => {
    const journal = JSON.parse(read('migrations/meta/_journal.json')) as { entries: Array<{ idx: number; tag: string; when: number }> }
    const e29 = journal.entries.find((e) => e.idx === 29)!
    const e28 = journal.entries.find((e) => e.idx === 28)!
    expect(e29.tag).toBe('0029_consulta_guardado')
    expect(e29.when).toBeGreaterThan(e28.when)
  })

  it('la vuelta atrás borra solo estas tres tablas, en transacción, y no está en migrations/', () => {
    const revert = read('rollback/0029_revert.sql')
    expect([...revert.matchAll(/DROP TABLE IF EXISTS "(\w+)"/g)].map((m) => m[1])).toEqual(['consulta_aprobaciones', 'consulta_revisiones', 'consultas'])
    expect(revert).toMatch(/BEGIN;[\s\S]*COMMIT;/)
  })
})
