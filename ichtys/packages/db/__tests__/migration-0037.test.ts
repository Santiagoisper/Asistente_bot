import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** Migración 0037: datos del sujeto (subject_attributes), de solo agregar. Lee el SQL: no hay base real aquí. */
const read = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8')
const sql = read('migrations/0037_subject_attributes.sql')
const code = sql.replace(/^\s*--.*$/gm, '')

describe('migración 0037', () => {
  it('es aditiva: tabla nueva y nada más', () => {
    expect(code).toMatch(/CREATE TABLE IF NOT EXISTS "subject_attributes"/)
    expect(code).not.toMatch(/\bINSERT\s|UPDATE\s+"|DELETE\s+FROM|DROP\s+TABLE|ALTER\s+TABLE\s+"(?!subject_attributes)/i)
  })
  it('cada dato va en una columna cifrada y en claro solo hay identificadores y cuándo', () => {
    const cols = code.split('CREATE TABLE IF NOT EXISTS "subject_attributes" (')[1]!.split('CONSTRAINT')[0]!
    for (const name of ['sex_encrypted', 'birth_month_encrypted', 'arm_encrypted']) expect(cols).toMatch(new RegExp(`"${name}" text,`))
    expect(cols).not.toMatch(/"(sex|birth|birth_month|arm|age)" /)
  })
  it('una fila no puede estar vacía', () => {
    expect(code).toMatch(/"sex_encrypted" IS NOT NULL OR "birth_month_encrypted" IS NOT NULL OR "arm_encrypted" IS NOT NULL/)
  })
  it('bloquea UPDATE, DELETE y TRUNCATE', () => {
    expect(code).toMatch(/CREATE TRIGGER "subject_attributes_no_update_delete" BEFORE UPDATE OR DELETE ON "subject_attributes" FOR EACH ROW/)
    expect(code).toMatch(/CREATE TRIGGER "subject_attributes_no_truncate" BEFORE TRUNCATE ON "subject_attributes" FOR EACH STATEMENT/)
    const fn = code.split('CREATE OR REPLACE FUNCTION')[1]!.split('LANGUAGE plpgsql')[0]!
    expect(fn).toMatch(/RAISE EXCEPTION 'subject_attributes es de solo agregar/)
    expect(fn).not.toMatch(/RETURN\s+(NEW|OLD)/i)
  })
  it('lleva organización, estudio y sujeto con clave foránea, y un índice para tomar la última fila', () => {
    for (const col of ['organization_id', 'study_id', 'subject_id']) expect(code).toMatch(new RegExp(`"subject_attributes_${col}_fk" FOREIGN KEY \\("${col}"\\)`))
    expect(code).toMatch(/CREATE INDEX IF NOT EXISTS "subject_attributes_org_study_subject_idx"[^;]*"organization_id","study_id","subject_id","recorded_at"/)
  })
  it('se puede aplicar dos veces y tiene vuelta atrás', () => {
    expect(code).toMatch(/CREATE OR REPLACE FUNCTION/)
    expect(code.match(/DROP TRIGGER IF EXISTS/g)).toHaveLength(2)
    expect(code.match(/EXCEPTION WHEN duplicate_object/g)).toHaveLength(3)
    const rb = read('rollback/0037_revert.sql').replace(/^\s*--.*$/gm, '')
    expect(rb).toMatch(/DROP TABLE IF EXISTS "subject_attributes"/)
    expect(rb).not.toMatch(/UPDATE\s+"|DELETE\s+FROM|\bINSERT\s/i)
  })
  it('está en el diario de migraciones', () => {
    expect(read('migrations/meta/_journal.json')).toMatch(/"tag": "0037_subject_attributes"/)
  })
  it('recorded_at toma la hora del INSERT (clock_timestamp), no la del inicio de la transacción', () => {
    expect(code).toMatch(/"recorded_at" timestamp with time zone DEFAULT clock_timestamp\(\) NOT NULL/)
  })
  it('R7: no usa el término vetado', () => {
    expect(`${sql}\n${read('rollback/0037_revert.sql')}`).not.toMatch(new RegExp('fir' + 'ma', 'i'))
  })
})
