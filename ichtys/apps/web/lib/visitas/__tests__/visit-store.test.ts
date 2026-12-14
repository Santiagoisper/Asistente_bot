import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Registro de visitas: la regla «una visita hecha no se repite» y la anulación, con una base simulada.
 * Cada rechazo se prueba por su causa exacta (VisitError.code), no solo por el hecho de fallar.
 */
const state = vi.hoisted(() => ({
  subjectRows: [{ id: 's1' }] as unknown[],
  visitRows: [] as Array<Record<string, unknown>>,
  inserted: [] as Array<Record<string, unknown>>,
  audits: [] as Array<Record<string, unknown>>,
  locked: 0,
}))

vi.mock('@ichtys/db', () => {
  const subjects = { __t: 'subjects' }
  const subjectVisits = { __t: 'subjectVisits', id: 'id', recordedAt: 'recordedAt' }
  const tx = {
    select: () => ({
      from: (table: { __t: string }) => ({
        where: () => {
          const rows = table.__t === 'subjects' ? state.subjectRows : state.visitRows
          return {
            for: async () => {
              state.locked += 1
              return rows
            },
            then: (ok: (v: unknown) => unknown) => Promise.resolve(rows).then(ok),
          }
        },
      }),
    }),
    insert: () => ({
      values: (v: Record<string, unknown>) => ({
        returning: async () => {
          state.inserted.push(v)
          return [{ id: `nuevo-${state.inserted.length}` }]
        },
      }),
    }),
  }
  return {
    and: (...a: unknown[]) => a,
    asc: (a: unknown) => a,
    eq: (a: unknown, b: unknown) => [a, b],
    subjects,
    subjectVisits,
    db: { transaction: async <T,>(work: (t: unknown) => Promise<T>) => work(tx), select: () => ({ from: () => ({ where: () => ({ orderBy: async () => [] }) }) }) },
  }
})
vi.mock('../../audit/audited-write', () => ({
  insertAuditLog: async (_tx: unknown, entry: Record<string, unknown>) => {
    state.audits.push(entry)
  },
}))
vi.mock('../../subjects/phi-fields', () => ({ encryptClinicalContent: (t: string) => `enc(${t})`, decryptClinicalContent: (t: string) => t.replace(/^enc\(|\)$/g, '') }))

import { VisitError, registerVisit, voidVisit } from '../visit-store'

const scope = { orgId: 'o1', studyId: 'st1', subjectId: 's1' }
const schedule = [
  { name: 'V1', order: 1 },
  { name: 'V2', order: 2 },
  { name: 'V3', order: 3 },
]
const hecha = (id: string, visitName: string) => ({ id, kind: 'completed', visitName, visitOrder: 1, occurredOn: '2026-12-01', voidsId: null })
const anulada = (id: string, voidsId: string) => ({ id, kind: 'voided', visitName: 'x', visitOrder: null, occurredOn: null, voidsId })
const codigo = async (p: Promise<unknown>) => ((await p.then(() => null, (e: unknown) => e)) as VisitError | null)?.code

beforeEach(() => {
  state.subjectRows = [{ id: 's1' }]
  state.visitRows = []
  state.inserted = []
  state.audits = []
  state.locked = 0
})

describe('registrar una visita', () => {
  it('registra con el alcance y el autor, bloquea al sujeto y deja la auditoría sin motivo ni texto libre', async () => {
    const res = await registerVisit({ scope, userId: 'u1', schedule, visitName: ' v2 ', occurredOn: '2026-12-10' })
    expect(res).toEqual({ id: 'nuevo-1' })
    expect(state.locked).toBe(1)
    expect(state.inserted[0]).toMatchObject({ organizationId: 'o1', studyId: 'st1', subjectId: 's1', kind: 'completed', visitName: 'V2', visitOrder: 2, occurredOn: '2026-12-10', recordedBy: 'u1' })
    expect(state.audits[0]).toMatchObject({ action: 'subject_visit.recorded', userId: 'u1', resourceType: 'subject_visits' })
  })

  it('una visita ya hecha no se repite (already_done) y no escribe nada', async () => {
    state.visitRows = [hecha('a', 'V2')]
    expect(await codigo(registerVisit({ scope, userId: 'u1', schedule, visitName: 'V2', occurredOn: '2026-12-10' }))).toBe('already_done')
    expect(state.inserted).toHaveLength(0)
    expect(state.audits).toHaveLength(0)
  })

  it('después de anular, la visita puede registrarse de nuevo', async () => {
    state.visitRows = [hecha('a', 'V2'), anulada('v', 'a')]
    await expect(registerVisit({ scope, userId: 'u1', schedule, visitName: 'V2', occurredOn: '2026-12-10' })).resolves.toEqual({ id: 'nuevo-1' })
  })

  it('una visita que no está en el cronograma se rechaza (visit_not_in_schedule) sin abrir la transacción', async () => {
    expect(await codigo(registerVisit({ scope, userId: 'u1', schedule, visitName: 'V9', occurredOn: '2026-12-10' }))).toBe('visit_not_in_schedule')
    expect(state.locked).toBe(0)
  })

  it('un sujeto que no es de este estudio y organización se rechaza (subject_not_found)', async () => {
    state.subjectRows = []
    expect(await codigo(registerVisit({ scope, userId: 'u1', schedule, visitName: 'V1', occurredOn: '2026-12-10' }))).toBe('subject_not_found')
    expect(state.inserted).toHaveLength(0)
  })
})

describe('anular un registro', () => {
  it('agrega una fila de anulación con el motivo cifrado y no toca la original', async () => {
    state.visitRows = [hecha('a', 'V2')]
    await voidVisit({ scope, userId: 'u2', recordId: 'a', reason: 'Se cargó en el paciente equivocado' })
    expect(state.inserted).toHaveLength(1)
    expect(state.inserted[0]).toMatchObject({ kind: 'voided', voidsId: 'a', visitName: 'V2', reasonEncrypted: 'enc(Se cargó en el paciente equivocado)', recordedBy: 'u2' })
    const auditado = JSON.stringify(state.audits[0])
    expect(state.audits[0]).toMatchObject({ action: 'subject_visit.voided' })
    expect(auditado).not.toContain('equivocado')
  })

  it('un registro inexistente o que ya es una anulación se rechaza (record_not_found)', async () => {
    state.visitRows = [hecha('a', 'V2'), anulada('v', 'a')]
    expect(await codigo(voidVisit({ scope, userId: 'u2', recordId: 'zzz', reason: 'motivo largo' }))).toBe('record_not_found')
    expect(await codigo(voidVisit({ scope, userId: 'u2', recordId: 'v', reason: 'motivo largo' }))).toBe('record_not_found')
  })

  it('un registro ya anulado no se anula dos veces (already_voided)', async () => {
    state.visitRows = [hecha('a', 'V2'), anulada('v', 'a')]
    expect(await codigo(voidVisit({ scope, userId: 'u2', recordId: 'a', reason: 'motivo largo' }))).toBe('already_voided')
    expect(state.inserted).toHaveLength(0)
  })
})
