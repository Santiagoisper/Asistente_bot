import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Delegaciones: otorgar, dar de baja (fila nueva, la original no se toca) y listar las no dadas de baja.
 * Cada rechazo se prueba por su causa exacta (DelegationServiceError.code), no solo por el hecho de fallar.
 */
const state = vi.hoisted(() => ({
  studyRows: [{ id: 'st1' }] as unknown[],
  delegationRows: [] as Array<Record<string, unknown>>,
  /** Qué devuelve cada consulta de delegaciones, en orden de llamada. */
  queue: [] as Array<unknown[]>,
  inserted: [] as Array<Record<string, unknown>>,
  locked: 0,
}))

vi.mock('@ichtys/db', () => {
  const studies = { __t: 'studies', id: 'id', organizationId: 'organizationId' }
  const studyDelegations = {
    __t: 'studyDelegations',
    id: 'id',
    organizationId: 'organizationId',
    studyId: 'studyId',
    kind: 'kind',
    revokesId: 'revokesId',
    recordedAt: 'recordedAt',
    userId: 'userId',
  }
  const tx = {
    select: () => ({
      from: (table: { __t: string }) => ({
        where: () => {
          const rows = table.__t === 'studies' ? state.studyRows : (state.queue.shift() ?? [])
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
    studies,
    studyDelegations,
    db: {
      transaction: async <T,>(work: (t: unknown) => Promise<T>) => work(tx),
      select: () => ({ from: () => ({ where: () => ({ orderBy: async () => state.delegationRows }) }) }),
    },
  }
})

import { DelegationServiceError, grantDelegation, listDelegations, revokeDelegation } from '../delegation-service'
import { db } from '@ichtys/db'

const scope = { orgId: 'o1', studyId: 'st1' }
const input = {
  userId: 'user-2',
  studyRole: 'sub_i' as const,
  tasks: ['visitas' as const, 'evolucion' as const],
  validFrom: '2026-12-01',
  validUntil: null,
  origin: 'alphi' as const,
}
const codigo = async (p: Promise<unknown>) => ((await p.then(() => null, (e: unknown) => e)) as DelegationServiceError | null)?.code
const asTx = async <T,>(work: (t: never) => Promise<T>): Promise<T> => db.transaction(work as never) as Promise<T>

const granted = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  kind: 'granted',
  userId: 'user-2',
  studyRole: 'sub_i',
  tasks: ['visitas'],
  validFrom: '2026-12-01',
  validUntil: null,
  origin: 'alphi',
  revokesId: null,
  recordedBy: 'admin-1',
  recordedAt: new Date('2026-12-01T10:00:00Z'),
  ...extra,
})
const baja = (id: string, revokesId: string) => ({ ...granted(id), kind: 'revoked', studyRole: null, tasks: null, validFrom: null, origin: null, revokesId })

beforeEach(() => {
  state.studyRows = [{ id: 'st1' }]
  state.delegationRows = []
  state.queue = []
  state.inserted = []
  state.locked = 0
})

describe('grantDelegation', () => {
  it('inserta una fila otorgada con la organización, el estudio, quien la cargó y los datos pedidos', async () => {
    const result = await asTx((tx) => grantDelegation(tx, { scope, actorId: 'admin-1', input }))
    expect(result).toEqual({ id: 'nuevo-1' })
    expect(state.inserted).toEqual([
      {
        organizationId: 'o1',
        studyId: 'st1',
        kind: 'granted',
        userId: 'user-2',
        studyRole: 'sub_i',
        tasks: ['visitas', 'evolucion'],
        validFrom: '2026-12-01',
        validUntil: null,
        origin: 'alphi',
        recordedBy: 'admin-1',
      },
    ])
  })

  it('un estudio que no es de la organización no recibe nada', async () => {
    state.studyRows = []
    expect(await codigo(asTx((tx) => grantDelegation(tx, { scope, actorId: 'admin-1', input })))).toBe('study_not_found')
    expect(state.inserted).toEqual([])
  })
})

describe('revokeDelegation', () => {
  it('agrega una fila de baja que apunta a la original, bloqueándola antes', async () => {
    state.queue = [[{ id: 'd1', userId: 'user-2' }], []]
    const result = await asTx((tx) => revokeDelegation(tx, { scope, actorId: 'admin-1', delegationId: 'd1' }))
    expect(result).toEqual({ id: 'nuevo-1', userId: 'user-2' })
    expect(state.locked).toBe(1)
    expect(state.inserted).toEqual([
      { organizationId: 'o1', studyId: 'st1', kind: 'revoked', userId: 'user-2', revokesId: 'd1', recordedBy: 'admin-1' },
    ])
  })

  it('una delegación que no existe en ese estudio y organización: not_found', async () => {
    state.queue = [[]]
    expect(await codigo(asTx((tx) => revokeDelegation(tx, { scope, actorId: 'admin-1', delegationId: 'd9' })))).toBe('not_found')
    expect(state.inserted).toEqual([])
  })

  it('una delegación ya dada de baja: already_revoked, sin fila nueva', async () => {
    state.queue = [[{ id: 'd1', userId: 'user-2' }], [{ id: 'b1' }]]
    expect(await codigo(asTx((tx) => revokeDelegation(tx, { scope, actorId: 'admin-1', delegationId: 'd1' })))).toBe('already_revoked')
    expect(state.inserted).toEqual([])
  })
})

describe('listDelegations', () => {
  it('lista las otorgadas que no tienen baja y calcula su estado frente a hoy', async () => {
    state.delegationRows = [
      granted('d1'),
      granted('d2', { validFrom: '2027-01-10' }),
      granted('d3', { validFrom: '2026-01-01', validUntil: '2026-06-30' }),
      granted('d4'),
      baja('b4', 'd4'),
    ]
    const rows = await listDelegations(scope, '2026-12-14')
    expect(rows.map((r) => [r.id, r.status])).toEqual([
      ['d1', 'current'],
      ['d2', 'upcoming'],
      ['d3', 'expired'],
    ])
  })

  it('sin filas: lista vacía', async () => {
    expect(await listDelegations(scope, '2026-12-14')).toEqual([])
  })
})
