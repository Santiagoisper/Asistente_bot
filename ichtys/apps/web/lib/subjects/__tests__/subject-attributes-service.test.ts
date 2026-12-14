import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Datos del sujeto: cada dato se cifra por separado, una corrección es una fila nueva con los tres datos, y
 * «no cambió nada» no escribe. Cada rechazo se prueba por su causa exacta (AttributeServiceError.code).
 */
const state = vi.hoisted(() => ({
  subjectRows: [{ id: 's1' }] as unknown[],
  latestRows: [] as Array<Record<string, unknown>>,
  inserted: [] as Array<Record<string, unknown>>,
  locked: 0,
}))

vi.mock('../phi-fields', () => ({
  encryptClinicalContent: (t: string) => `enc(${t})`,
  decryptClinicalContent: (t: string) => t.replace(/^enc\(|\)$/g, ''),
}))

vi.mock('@ichtys/db', () => {
  const subjects = { __t: 'subjects', id: 'id', organizationId: 'o', studyId: 's' }
  const subjectAttributes = { __t: 'subjectAttributes', organizationId: 'o', studyId: 's', subjectId: 'sub', recordedAt: 'r' }
  const rows = (table: { __t: string }) => (table.__t === 'subjects' ? state.subjectRows : state.latestRows)
  const tx = {
    select: () => ({
      from: (table: { __t: string }) => ({
        where: () => ({
          for: async () => {
            state.locked += 1
            return rows(table)
          },
          orderBy: () => ({ limit: async () => rows(table) }),
        }),
      }),
    }),
    insert: () => ({
      values: (v: Record<string, unknown>) => ({
        returning: async () => {
          state.inserted.push(v)
          return [{ id: 'nuevo' }]
        },
      }),
    }),
  }
  return {
    and: (...a: unknown[]) => a,
    desc: (a: unknown) => a,
    eq: (a: unknown, b: unknown) => [a, b],
    subjects,
    subjectAttributes,
    db: { select: tx.select },
    __tx: tx,
  }
})

import * as dbModule from '@ichtys/db'
import { AttributeServiceError, getCurrentAttributes, recordAttributes } from '../subject-attributes-service'

const tx = (dbModule as unknown as { __tx: Parameters<typeof recordAttributes>[0] }).__tx
const scope = { orgId: 'o1', studyId: 'st1', subjectId: 's1' }
const fila = (extra: Record<string, unknown> = {}) => ({
  sexEncrypted: 'enc(femenino)',
  birthMonthEncrypted: 'enc(1970-03)',
  armEncrypted: null,
  recordedBy: 'u1',
  recordedAt: new Date('2026-12-14T12:00:00Z'),
  ...extra,
})

beforeEach(() => {
  state.subjectRows = [{ id: 's1' }]
  state.latestRows = []
  state.inserted = []
  state.locked = 0
})

describe('recordAttributes', () => {
  it('cifra cada dato por separado y no escribe el valor en claro', async () => {
    const out = await recordAttributes(tx, { scope, actorId: 'u2', input: { sex: 'masculino', birth: '1980-11' } })
    expect(out).toEqual({ id: 'nuevo', changed: ['sex', 'birth'] })
    expect(state.inserted).toEqual([
      { organizationId: 'o1', studyId: 'st1', subjectId: 's1', sexEncrypted: 'enc(masculino)', birthMonthEncrypted: 'enc(1980-11)', armEncrypted: null, recordedBy: 'u2' },
    ])
    expect(JSON.stringify(state.inserted)).not.toMatch(/"masculino"|"1980-11"/)
  })

  it('bloquea la fila del sujeto antes de leer lo vigente', async () => {
    await recordAttributes(tx, { scope, actorId: 'u2', input: { sex: 'otro' } })
    expect(state.locked).toBe(1)
  })

  it('corregir un dato copia los otros de la fila vigente (una sola fila alcanza para leer)', async () => {
    state.latestRows = [fila()]
    const out = await recordAttributes(tx, { scope, actorId: 'u2', input: { birth: '1971-04' } })
    expect(out.changed).toEqual(['birth'])
    expect(state.inserted[0]).toMatchObject({ sexEncrypted: 'enc(femenino)', birthMonthEncrypted: 'enc(1971-04)' })
  })

  it('conserva la rama ya cargada', async () => {
    state.latestRows = [fila({ armEncrypted: 'enc(rama-b)' })]
    await recordAttributes(tx, { scope, actorId: 'u2', input: { sex: 'otro' } })
    expect(state.inserted[0]).toMatchObject({ armEncrypted: 'enc(rama-b)' })
  })

  it('corregir la rama es una fila nueva con la rama cambiada y changed lleva «arm»', async () => {
    state.latestRows = [fila({ armEncrypted: 'enc(rama-b)' })]
    const out = await recordAttributes(tx, { scope, actorId: 'u2', input: { arm: 'rama-a' } })
    expect(out.changed).toEqual(['arm'])
    expect(state.inserted[0]).toMatchObject({ armEncrypted: 'enc(rama-a)', sexEncrypted: 'enc(femenino)' })
  })

  it('borrar una rama mal cargada guarda null y no toca los otros datos', async () => {
    state.latestRows = [fila({ armEncrypted: 'enc(rama-b)' })]
    const out = await recordAttributes(tx, { scope, actorId: 'u2', input: { arm: null } })
    expect(out.changed).toEqual(['arm'])
    expect(state.inserted[0]).toMatchObject({ armEncrypted: null, sexEncrypted: 'enc(femenino)' })
  })

  it('cargar un solo dato deja el otro como «no cargado», no como «no»', async () => {
    await recordAttributes(tx, { scope, actorId: 'u2', input: { sex: 'femenino' } })
    expect(state.inserted[0]).toMatchObject({ sexEncrypted: 'enc(femenino)', birthMonthEncrypted: null })
  })

  it('si nada cambia, no escribe y responde no_change', async () => {
    state.latestRows = [fila()]
    await expect(recordAttributes(tx, { scope, actorId: 'u2', input: { sex: 'femenino', birth: '1970-03' } })).rejects.toMatchObject({ code: 'no_change' })
    expect(state.inserted).toEqual([])
  })

  it('un sujeto que no es de ese estudio u organización responde subject_not_found', async () => {
    state.subjectRows = []
    const err = await recordAttributes(tx, { scope, actorId: 'u2', input: { sex: 'femenino' } }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AttributeServiceError)
    expect((err as AttributeServiceError).code).toBe('subject_not_found')
    expect(state.inserted).toEqual([])
  })
})

describe('getCurrentAttributes', () => {
  it('sin nada cargado devuelve null', async () => {
    expect(await getCurrentAttributes(scope)).toBeNull()
  })

  it('descifra la fila vigente', async () => {
    state.latestRows = [fila({ birthMonthEncrypted: null })]
    expect(await getCurrentAttributes(scope)).toEqual({ sex: 'femenino', birth: null, arm: null, recordedBy: 'u1', recordedAt: '2026-12-14T12:00:00.000Z' })
  })

  it('la rama guardada se descifra con el resto', async () => {
    state.latestRows = [fila({ armEncrypted: 'enc(rama-a)' })]
    expect(await getCurrentAttributes(scope)).toMatchObject({ arm: 'rama-a' })
  })

  it('un valor guardado que no es de la lista se lee como «no cargado», nunca se inventa', async () => {
    state.latestRows = [fila({ sexEncrypted: 'enc(mujer)', birthMonthEncrypted: 'enc(basura)' })]
    expect(await getCurrentAttributes(scope)).toMatchObject({ sex: null, birth: null })
  })
})
