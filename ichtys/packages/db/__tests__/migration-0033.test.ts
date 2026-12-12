import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Migración 0033: la constancia guardada (subject_consents) no se cambia ni se
 * borra desde la base. Lee el SQL (no hay base real en estas pruebas): vigila
 * que cada cierre exista y que no toque filas. La prueba con base descartable
 * de verdad (INSERT y los tres rechazos) se hace fuera de la suite; ver el
 * informe del PR.
 */
const read = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8')
const sql = read('migrations/0033_subject_consents.sql')
const code = sql.replace(/^\s*--.*$/gm, '')

describe('migración 0033', () => {
  it('no cambia ni borra ninguna fila existente: tabla nueva y nada más', () => {
    expect(code).toMatch(/CREATE TABLE IF NOT EXISTS "subject_consents"/)
    expect(code).not.toMatch(/\bINSERT\s|UPDATE\s+"|DELETE\s+FROM|DROP\s+TABLE|ALTER\s+TABLE\s+"(?!subject_consents)/i)
  })

  it('bloquea UPDATE y DELETE fila por fila, y TRUNCATE (como la 0031)', () => {
    expect(code).toMatch(/CREATE TRIGGER "subject_consents_no_update_delete" BEFORE UPDATE OR DELETE ON "subject_consents" FOR EACH ROW/)
    expect(code).toMatch(/CREATE TRIGGER "subject_consents_no_truncate" BEFORE TRUNCATE ON "subject_consents" FOR EACH STATEMENT/)
  })

  it('la función corta con error (no devuelve la fila) y dice que es de solo agregar', () => {
    const fn = code.split('CREATE OR REPLACE FUNCTION')[1]!.split('LANGUAGE plpgsql')[0]!
    expect(fn).toMatch(/RAISE EXCEPTION 'subject_consents es de solo agregar/)
    expect(fn).not.toMatch(/RETURN\s+(NEW|OLD)/i)
  })

  it('se puede aplicar dos veces: función con OR REPLACE y triggers con DROP IF EXISTS', () => {
    expect(code).toMatch(/CREATE OR REPLACE FUNCTION/)
    expect(code.match(/DROP TRIGGER IF EXISTS/g)).toHaveLength(2)
  })

  it('declara el límite honesto: el dueño de la base puede apagarlo', () => {
    expect(sql).toMatch(/dueño de la base/)
  })

  it('la vuelta atrás saca la tabla y la función, sin tocar otra cosa', () => {
    const rb = read('rollback/0033_revert.sql').replace(/^\s*--.*$/gm, '')
    expect(rb).toMatch(/DROP TABLE IF EXISTS "subject_consents"/)
    expect(rb).toMatch(/DROP FUNCTION IF EXISTS "subject_consents_block_change"/)
    expect(rb).not.toMatch(/UPDATE\s+"|DELETE\s+FROM|\bINSERT\s/i)
  })

  it('los términos siguen a R7: en la migración y su vuelta atrás solo se habla de constancia', () => {
    // El patrón se arma por partes para que este archivo tampoco la contenga.
    const vetada = new RegExp('fir' + 'ma', 'i')
    expect(`${sql}\n${read('rollback/0033_revert.sql')}`).not.toMatch(vetada)
  })
})

/**
 * Mutación L-003: borrá del SQL la línea del trigger BEFORE TRUNCATE (o la del
 * UPDATE OR DELETE). Este archivo debe fallar en «bloquea UPDATE y DELETE fila
 * por fila, y TRUNCATE» por el trigger que falta — y contra una base
 * descartable, la operación bloqueada pasa a salir bien.
 */
