import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * El listado de pacientes dictables de /dictado. El filtro por organización y alcance ya lo vigila
 * tests/leakage; acá se prueba que la consulta lo pide (where y scope presentes), que mapea solo
 * códigos operacionales y que conserva el techo defensivo.
 */
const mocks = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  calls: [] as Array<{ table: string; where: unknown; limit: number }>,
  scopeArgs: [] as Array<unknown[]>,
}))

vi.mock('@ichtys/db', () => {
  const table = (name: string) =>
    new Proxy({ __table: name }, { get: (_t, k) => (k === '__table' ? name : `${name}.${String(k)}`) })
  const query = () => {
    const state = { table: '', where: undefined as unknown, limit: 0 }
    const done = () => {
      mocks.calls.push({ table: state.table, where: state.where, limit: state.limit })
      return Promise.resolve(mocks.rows)
    }
    const chain: Record<string, unknown> = {
      from: (t: { __table: string }) => ((state.table = t.__table), chain),
      innerJoin: () => chain,
      where: (w: unknown) => ((state.where = w), chain),
      orderBy: () => chain,
      limit: (n: number) => ((state.limit = n), done()),
      then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => done().then(ok, ko),
    }
    return chain
  }
  return {
    db: { select: () => query() },
    subjects: table('subjects'),
    studies: table('studies'),
    and: (...parts: unknown[]) => ({ and: parts }),
    eq: (col: unknown, value: unknown) => ({ eq: [col, value] }),
    asc: (col: unknown) => ({ asc: col }),
  }
})

vi.mock('@ichtys/auth/study-scope', () => ({
  studyScopeFilter: (...args: unknown[]) => {
    mocks.scopeArgs.push(args)
    return { scope: true }
  },
}))

import { DICTATABLE_SUBJECTS_LIMIT, listDictatableSubjects } from '../pick-subject'

const scope = { mode: 'all' } as never

beforeEach(() => {
  mocks.rows = []
  mocks.calls = []
  mocks.scopeArgs = []
})

describe('listDictatableSubjects', () => {
  it('mapea las filas a los códigos del paciente y su protocolo', async () => {
    mocks.rows = [{ subjectId: 's1', studyId: 'e1', subjectCode: 'GZBO-001', studyName: 'Estudio Uno' }]
    await expect(listDictatableSubjects('org-a', scope)).resolves.toEqual([
      { subjectId: 's1', studyId: 'e1', subjectCode: 'GZBO-001', studyName: 'Estudio Uno' },
    ])
  })

  it('consulta subjects con filtro de alcance y techo defensivo', async () => {
    await listDictatableSubjects('org-a', scope)
    const call = mocks.calls[0]!
    expect(call.table).toBe('subjects')
    expect(call.where).toBeDefined()
    expect(call.limit).toBe(DICTATABLE_SUBJECTS_LIMIT)
    // El alcance se pide sobre el study_id de subjects (la propiedad de la tabla subjects).
    expect(mocks.scopeArgs[0]?.[1]).toBe('subjects.studyId')
  })
})
