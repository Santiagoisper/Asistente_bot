import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Migración 0032: las tablas del enlace de teléfono por QR
 * (docs/decisions/telefono-como-microfono-y-consentimiento.md, D26).
 * Lee el SQL (no hay base real en estas pruebas): la migración es aditiva,
 * idempotente y declara exactamente las columnas del contrato único del brief.
 */
const read = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8')
const sql = read('migrations/0032_phone_links.sql')
const code = sql.replace(/^\s*--.*$/gm, '')

describe('migración 0032', () => {
  it('es aditiva: no cambia ni borra nada de lo que ya existía', () => {
    // Patrón de la casa (consulta-evolucion): ADD COLUMN/ADD CONSTRAINT son adiciones
    // válidas; lo vedado es modificar o sacar lo existente.
    expect(code).not.toMatch(/DROP\s|DELETE\s+FROM|TRUNCATE|UPDATE\s|ALTER\s+COLUMN|RENAME\s/i)
  })

  it('se puede aplicar dos veces: todo va con IF NOT EXISTS y los FK toleran repetirse', () => {
    const creates = code.match(/CREATE TABLE IF NOT EXISTS/g) ?? []
    expect(creates).toHaveLength(2)
    expect(code.match(/CREATE (?:UNIQUE )?INDEX IF NOT EXISTS/g)).toHaveLength(5)
    expect(code.match(/EXCEPTION WHEN duplicate_object THEN null; END \$\$/g)).toHaveLength(4)
  })

  it('phone_links declara las columnas del contrato y ninguna más', () => {
    const bloque = code.split('CREATE TABLE IF NOT EXISTS "phone_links"')[1]!.split('CREATE UNIQUE INDEX')[0]!
    // [a-z0-9_]: los nombres de columna pueden traer dígitos (consent_text_sha256).
    const columnas = [...bloque.matchAll(/^\t"([a-z0-9_]+)" /gm)].map((m) => m[1])
    expect(columnas.sort()).toEqual(
      [
        'id', 'organization_id', 'study_id', 'subject_id', 'purpose', 'token_hash', 'status',
        'consent_text_sha256', 'consent_version', 'created_by', 'created_at', 'expires_at', 'used_at',
      ].sort(),
    )
  })

  it('phone_link_payloads declara las columnas del contrato y ninguna más', () => {
    const bloque = code.split('CREATE TABLE IF NOT EXISTS "phone_link_payloads"')[1]!.split('CREATE UNIQUE INDEX')[0]!
    const columnas = [...bloque.matchAll(/^\t"([a-z0-9_]+)" /gm)].map((m) => m[1])
    expect(columnas.sort()).toEqual(
      ['id', 'link_id', 'kind', 'mime', 'size_bytes', 'content_encrypted', 'expires_at', 'consumed_at'].sort(),
    )
  })

  it('el token vive solo como hash: único y con índice para buscar sin barrer la tabla', () => {
    expect(code).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS "phone_links_token_hash_uniq" ON "phone_links" USING btree \("token_hash"\)/)
  })

  it('un solo envío por enlace: link_id es único en los sobres', () => {
    expect(code).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS "phone_link_payloads_link_id_uniq" ON "phone_link_payloads" USING btree \("link_id"\)/)
  })

  it('la única columna de contenido es la cifrada, y se vacía al retirarla', () => {
    expect(code).toMatch(/"content_encrypted" text,\n/)
    // Las listas exactas de arriba son la garantía: no hay columnas de contenido en claro
    // porque no hay columnas fuera del contrato. La huella del texto de la constancia
    // (un hash) y la versión (un rótulo) son lo único que el enlace guarda del texto.
    expect(code).toMatch(/"consent_text_sha256" text,/)
    expect(code).not.toMatch(/"consent_text" /)
  })

  it('cada tabla cuelga de su organización por clave foránea con borrado en cascada', () => {
    expect(code).toMatch(/"phone_links_organization_id_fk" FOREIGN KEY \("organization_id"\) REFERENCES "organizations"\("id"\) ON DELETE cascade/)
    expect(code).toMatch(/"phone_links_study_id_fk" FOREIGN KEY \("study_id"\) REFERENCES "studies"\("id"\) ON DELETE cascade/)
    expect(code).toMatch(/"phone_links_subject_id_fk" FOREIGN KEY \("subject_id"\) REFERENCES "subjects"\("id"\) ON DELETE cascade/)
    expect(code).toMatch(/"phone_link_payloads_link_id_fk" FOREIGN KEY \("link_id"\) REFERENCES "phone_links"\("id"\) ON DELETE cascade/)
  })

  it('declara la decisión que la respalda', () => {
    expect(sql).toMatch(/telefono-como-microfono-y-consentimiento\.md, D26/)
  })
})
