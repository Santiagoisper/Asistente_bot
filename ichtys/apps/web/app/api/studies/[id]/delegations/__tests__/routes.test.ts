/**
 * GET/POST /api/studies/[id]/delegations y DELETE .../[delegationId]: quién puede (D1), qué se rechaza y por qué
 * causa exacta, y que cada escritura deje su registro en la misma transacción (R3). La base y el servicio son
 * dobles; la política de quién administra accesos es la real de lib/access/permissions.
 */
import { AccessError } from '@ichtys/auth'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  canManage: true,
  noSession: false,
  userId: 'admin-1',
  member: { userId: 'user-2' } as unknown,
  rateLimited: null as Response | null,
  grantResult: { id: 'del-1' } as { id: string },
  grantError: null as Error | null,
  revokeError: null as Error | null,
  listed: [] as unknown[],
  audits: [] as Array<Record<string, unknown>>,
  calls: [] as Array<Record<string, unknown>>,
}))

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ orgId: 'clerk-org' }) }))
vi.mock('../../../../../../lib/access/org-context', () => ({
  resolveOrgAccessContext: async () => {
    if (state.noSession) throw new AccessError('Unauthorized', 401)
    return { userId: state.userId, orgId: 'org-1', clerkOrgId: 'clerk-org', access: { canManage: state.canManage } }
  },
}))
vi.mock('../../../../../../lib/access/permissions', () => ({ canManageOrgAccess: (access: { canManage: boolean }) => access.canManage }))
vi.mock('../../../../../../lib/access/org-members', () => ({ findOrgMember: async () => state.member }))
vi.mock('../../../../../../lib/os/org-settings', () => ({ loadOrgTimeZone: async () => 'America/Argentina/Buenos_Aires' }))
vi.mock('../../../../../../lib/security/clinical-rate-limit', () => ({ clinicalRateLimit: async () => state.rateLimited }))
vi.mock('../../../../../../lib/audit/audited-write', () => ({
  auditedWrite: async <T,>(write: (tx: unknown) => Promise<T>, audit: (r: T) => Record<string, unknown>) => {
    const result = await write({})
    state.audits.push(audit(result))
    return result
  },
}))
vi.mock('../../../../../../lib/access/delegation-service', async () => {
  class DelegationServiceError extends Error {
    constructor(readonly code: string) {
      super(code)
    }
  }
  return {
    DelegationServiceError,
    listDelegations: async (scope: unknown, today: string) => {
      state.calls.push({ list: scope, today })
      return state.listed
    },
    grantDelegation: async (_tx: unknown, params: Record<string, unknown>) => {
      if (state.grantError) throw state.grantError
      state.calls.push({ grant: params })
      return state.grantResult
    },
    revokeDelegation: async (_tx: unknown, params: Record<string, unknown>) => {
      if (state.revokeError) throw state.revokeError
      state.calls.push({ revoke: params })
      return { id: 'baja-1', userId: 'user-2' }
    },
  }
})

import { DelegationServiceError } from '../../../../../../lib/access/delegation-service'
import { DELETE } from '../[delegationId]/route'
import { GET, POST } from '../route'

const STUDY = '11111111-1111-4111-8111-111111111111'
const DEL = '22222222-2222-4222-8222-222222222222'
const ctx = { params: Promise.resolve({ id: STUDY }) }
const ctxDel = { params: Promise.resolve({ id: STUDY, delegationId: DEL }) }
const body = { userId: 'user-2', studyRole: 'sub_i', tasks: ['visitas'], validFrom: '2026-12-01' }
const post = (payload: unknown, c = ctx) =>
  POST(new Request('https://x.test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }), c)
const del = (c = ctxDel) => DELETE(new Request('https://x.test', { method: 'DELETE' }), c)

beforeEach(() => {
  state.canManage = true
  state.noSession = false
  state.userId = 'admin-1'
  state.member = { userId: 'user-2' }
  state.rateLimited = null
  state.grantResult = { id: 'del-1' }
  state.grantError = null
  state.revokeError = null
  state.listed = []
  state.audits = []
  state.calls = []
})

describe('quién puede (D1)', () => {
  it('quien no administra accesos recibe 403 en las tres rutas y no se escribe nada', async () => {
    state.canManage = false
    expect((await GET(new Request('https://x.test'), ctx)).status).toBe(403)
    expect((await post(body)).status).toBe(403)
    expect((await del()).status).toBe(403)
    expect(state.calls).toEqual([])
    expect(state.audits).toEqual([])
  })

  it('nadie se carga una delegación a sí mismo: 403 self_delegation', async () => {
    state.userId = 'user-2'
    const res = await post(body)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'self_delegation' })
    expect(state.calls).toEqual([])
  })
})

describe('POST', () => {
  it('otorga, responde 201 y deja el registro con solo listas cerradas y fechas', async () => {
    const res = await post({ ...body, validUntil: '2027-01-31' })
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ id: 'del-1' })
    expect(state.calls[0]).toMatchObject({ grant: { scope: { orgId: 'org-1', studyId: STUDY }, actorId: 'admin-1' } })
    expect(state.audits).toEqual([
      {
        action: 'study_delegation.granted',
        orgId: 'org-1',
        studyId: STUDY,
        userId: 'admin-1',
        resourceType: 'study_delegation',
        resourceId: 'del-1',
        metadata: { memberUserId: 'user-2', studyRole: 'sub_i', tasks: ['visitas'], validFrom: '2026-12-01', validUntil: '2027-01-31', origin: 'alphi' },
      },
    ])
  })

  it.each([
    ['campo de más', { ...body, notes: 'x' }],
    ['rol inválido', { ...body, studyRole: 'jefe' }],
    ['sin tareas', { ...body, tasks: [] }],
  ])('rechaza con 400 invalid_input: %s', async (_name, payload) => {
    const res = await post(payload)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_input' })
    expect(state.audits).toEqual([])
  })

  it('un cuerpo que no es JSON es 400', async () => {
    const res = await POST(new Request('https://x.test', { method: 'POST', body: 'no-json' }), ctx)
    expect(res.status).toBe(400)
  })

  it('una persona que ya no está en la organización: 404 not_a_member', async () => {
    state.member = null
    const res = await post(body)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_a_member' })
    expect(state.audits).toEqual([])
  })

  it('un identificador de estudio que no es UUID: 404 y no toca el servicio', async () => {
    const res = await post(body, { params: Promise.resolve({ id: 'no-es-uuid' }) })
    expect(res.status).toBe(404)
    expect(state.calls).toEqual([])
  })

  it('un estudio de otra organización: 404 study_not_found', async () => {
    state.grantError = new DelegationServiceError('study_not_found')
    const res = await post(body)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'study_not_found' })
    expect(state.audits).toEqual([])
  })

  it('el tope de pedidos corta antes de leer el cuerpo', async () => {
    state.rateLimited = new Response('slow down', { status: 429 })
    expect((await post(body)).status).toBe(429)
    expect(state.calls).toEqual([])
  })

  it('sin sesión: 401 y no se escribe nada', async () => {
    state.noSession = true
    expect((await post(body)).status).toBe(401)
    expect(state.calls).toEqual([])
  })
})

describe('GET', () => {
  it('devuelve las delegaciones con el día de hoy en la zona del centro', async () => {
    state.listed = [{ id: 'd1' }]
    const res = await GET(new Request('https://x.test'), ctx)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ delegations: [{ id: 'd1' }] })
    expect(state.calls[0]).toMatchObject({ list: { orgId: 'org-1', studyId: STUDY } })
    expect(String(state.calls[0]!.today)).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})

describe('DELETE', () => {
  it('da de baja y deja el registro con la delegación original', async () => {
    const res = await del()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ id: 'baja-1' })
    expect(state.audits).toEqual([
      {
        action: 'study_delegation.revoked',
        orgId: 'org-1',
        studyId: STUDY,
        userId: 'admin-1',
        resourceType: 'study_delegation',
        resourceId: 'baja-1',
        metadata: { memberUserId: 'user-2', revokesId: DEL },
      },
    ])
  })

  it('una delegación inexistente es 404 not_found y una ya dada de baja es 409 already_revoked', async () => {
    state.revokeError = new DelegationServiceError('not_found')
    const missing = await del()
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({ error: 'not_found' })
    state.revokeError = new DelegationServiceError('already_revoked')
    const twice = await del()
    expect(twice.status).toBe(409)
    expect(await twice.json()).toEqual({ error: 'already_revoked' })
    expect(state.audits).toEqual([])
  })

  it('un identificador de delegación que no es UUID: 404', async () => {
    expect((await del({ params: Promise.resolve({ id: STUDY, delegationId: 'x' }) })).status).toBe(404)
    expect(state.calls).toEqual([])
  })
})
