import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetPhoneLinksFixture, fx, makePhoneLinksDbMock } from '../../../../../../../../../lib/phone-links/__tests__/phone-links-db-fixture'

/**
 * Las rutas del médico (D26): el estado de un enlace (GET, para el polling de
 * la computadora) y su revocación (DELETE). El alcance viene SIEMPRE del
 * acceso validado (organización, estudio y sujeto de la sesión), nunca de la
 * URL: un enlace ajeno es indistinguible de uno inexistente. Los estados
 * vencido y revocado son respuestas, no errores; el vencimiento perezoso hace
 * que el polling sea también la limpieza de los sobres que nadie retiró.
 */
const mocks = vi.hoisted(() => {
  class MockAccessError extends Error {
    constructor(message: string, readonly status: 401 | 403 | 404) {
      super(message)
    }
  }
  return {
    AccessError: MockAccessError,
    validateSubjectAccess: vi.fn(),
    limit: vi.fn(),
  }
})

vi.mock('@ichtys/auth', () => ({
  validateSubjectAccess: mocks.validateSubjectAccess,
  handleApiError: (err: unknown) =>
    err instanceof mocks.AccessError ? new Response('denied', { status: err.status }) : new Response('Internal Server Error', { status: 500 }),
}))
vi.mock('@ichtys/db', async (importOriginal) => makePhoneLinksDbMock(await importOriginal<typeof import('@ichtys/db')>()))
vi.mock('../../../../../../../../../lib/security/clinical-rate-limit', () => ({ clinicalRateLimit: mocks.limit }))

import { DELETE, GET } from '../route'

const STUDY = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '22222222-2222-4222-8222-222222222222'
/** Identificador de enlace con forma de UUID: la ruta lo exige. */
const LINK = '44444444-4444-4444-8444-444444444444'
const OTRO_ESTUDIO = '55555555-5555-4555-8555-555555555555'
const OTRO_SUJETO = '66666666-6666-4666-8666-666666666666'
const VENCIDO = new Date('2026-12-11T14:00:00.000Z')
const VIVO = new Date('2026-12-11T16:00:00.000Z')

const context = { orgId: 'org-a', userId: 'user_medica', study: { id: STUDY }, subject: { id: SUBJECT } }

/** Semilla de un enlace dentro del alcance de la sesión; el reloj corre en las 15:00. */
function sembrar(overrides: Record<string, unknown>) {
  const row = {
    id: LINK,
    organizationId: context.orgId,
    studyId: STUDY,
    subjectId: SUBJECT,
    purpose: 'mic',
    tokenHash: 'f'.repeat(64),
    status: 'pending',
    consentTextSha256: null,
    consentVersion: null,
    createdBy: 'user_medica',
    createdAt: new Date('2026-12-11T14:59:00.000Z'),
    expiresAt: VIVO,
    usedAt: null,
    ...overrides,
  }
  fx.phoneLinkRows.push(row)
  return row
}

function sembrarSobre(overrides: Record<string, unknown> = {}) {
  const row = {
    id: 'p1',
    linkId: LINK,
    kind: 'mic',
    mime: 'audio/webm',
    sizeBytes: 6,
    contentEncrypted: 'v1:ENC',
    expiresAt: new Date('2026-12-11T15:15:00.000Z'),
    consumedAt: null,
    ...overrides,
  }
  fx.payloadRows.push(row)
  return row
}

const params = () => ({ params: Promise.resolve({ id: STUDY, subjectId: SUBJECT, linkId: LINK }) })

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-11T15:00:00.000Z'))
  resetPhoneLinksFixture()
  mocks.validateSubjectAccess.mockReset().mockResolvedValue(context)
  mocks.limit.mockReset().mockResolvedValue(null)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('antes de tocar la base', () => {
  it('sin sesión de médico → 401 y no se lee nada', async () => {
    mocks.validateSubjectAccess.mockRejectedValue(new mocks.AccessError('sin sesión', 401))
    const res = await GET(new Request('http://test/x'), params())
    expect(res.status).toBe(401)
    expect(fx.transactions).toBe(0)
  })

  it('si el límite responde, se devuelve esa respuesta y no se toca nada', async () => {
    sembrar({})
    mocks.limit.mockResolvedValue(new Response('slow down', { status: 429 }))
    const res = await GET(new Request('http://test/x'), params())
    expect(res.status).toBe(429)
    expect(fx.transactions).toBe(0)
  })

  it('un linkId sin forma de UUID → 404 sin llegar a la base', async () => {
    const res = await GET(new Request('http://test/x'), { params: Promise.resolve({ id: STUDY, subjectId: SUBJECT, linkId: 'no-un-uuid' }) })
    expect(res.status).toBe(404)
    expect(fx.transactions).toBe(0)
  })
})

describe('fugas: un enlace fuera del alcance de la sesión es como uno inexistente', () => {
  it('enlace de OTRA organización → 404, sin confirmar nada ni entregar nada', async () => {
    sembrar({ organizationId: 'org-b' })
    sembrarSobre()
    const res = await GET(new Request('http://test/x'), params())
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'link_not_found' })
    expect(fx.phoneLinkRows[0]!['status']).toBe('pending')
    expect(fx.payloadRows).toHaveLength(1)
    expect(fx.audits).toEqual([])
  })

  it('enlace de OTRO estudio (misma organización) → 404', async () => {
    sembrar({ studyId: OTRO_ESTUDIO })
    const res = await GET(new Request('http://test/x'), params())
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'link_not_found' })
    expect(fx.phoneLinkRows[0]!['status']).toBe('pending')
    expect(fx.audits).toEqual([])
  })

  it('enlace de OTRO sujeto del mismo estudio → 404', async () => {
    sembrar({ subjectId: OTRO_SUJETO })
    const res = await GET(new Request('http://test/x'), params())
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'link_not_found' })
  })

  it('la revocación tampoco cruza la pared: DELETE de otra organización → 404 y no se revoca', async () => {
    sembrar({ organizationId: 'org-b' })
    sembrarSobre()
    const res = await DELETE(new Request('http://test/x', { method: 'DELETE' }), params())
    expect(res.status).toBe(404)
    expect(fx.phoneLinkRows[0]!['status']).toBe('pending')
    expect(fx.payloadRows).toHaveLength(1)
    expect(fx.audits).toEqual([])
  })
})

describe('GET: el estado para el polling', () => {
  it('pendiente → {status, hasPayload} y nada más', async () => {
    sembrar({})
    const res = await GET(new Request('http://test/x'), params())
    expect(res.status).toBe(200)
    const answer = (await res.json()) as Record<string, unknown>
    expect(Object.keys(answer).sort()).toEqual(['hasPayload', 'status'])
    expect(answer).toEqual({ status: 'pending', hasPayload: false })
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(fx.audits).toEqual([])
  })

  it('recibido con el sobre vivo → hasPayload true', async () => {
    sembrar({ status: 'received', usedAt: new Date('2026-12-11T14:58:00.000Z') })
    sembrarSobre()
    const res = await GET(new Request('http://test/x'), params())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'received', hasPayload: true })
  })

  it('recibido pero el sobre ya venció → el polling lo limpia: expired, contenido destruido y registrado', async () => {
    sembrar({ status: 'received', usedAt: new Date('2026-12-11T14:30:00.000Z') })
    sembrarSobre({ expiresAt: new Date('2026-12-11T14:45:00.000Z') })
    const res = await GET(new Request('http://test/x'), params())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'expired', hasPayload: false })
    expect(fx.payloadRows).toEqual([])
    expect(fx.phoneLinkRows[0]!['status']).toBe('expired')
    expect(fx.audits).toHaveLength(1)
    expect(fx.audits[0]!.action).toBe('phone_link.expire')
    expect(fx.audits[0]!.values['metadata']).toMatchObject({ purpose: 'mic', reason: 'payload_expired' })
    expect(fx.audits[0]!.values['userId']).toBe('user_medica')
  })

  it('enlace que venció sin ser usado → el toque lo marca y responde expired', async () => {
    sembrar({ expiresAt: VENCIDO })
    const res = await GET(new Request('http://test/x'), params())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'expired', hasPayload: false })
    expect(fx.phoneLinkRows[0]!['status']).toBe('expired')
    expect(fx.audits).toHaveLength(1)
    expect(fx.audits[0]!.values['metadata']).toMatchObject({ reason: 'link_expired' })
  })

  it('revocado y retirado también son estados, no errores', async () => {
    sembrar({ status: 'revoked' })
    const res = await GET(new Request('http://test/x'), params())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'revoked', hasPayload: false })

    resetPhoneLinksFixture()
    sembrar({ status: 'consumed' })
    const res2 = await GET(new Request('http://test/x'), params())
    expect(res2.status).toBe(200)
    expect(await res2.json()).toEqual({ status: 'consumed', hasPayload: false })
  })
})

describe('DELETE: revocar', () => {
  it('exige la capacidad de escribir evolución (clinical.author)', async () => {
    mocks.validateSubjectAccess.mockRejectedValue(new mocks.AccessError('sin capacidad', 403))
    const res = await DELETE(new Request('http://test/x', { method: 'DELETE' }), params())
    expect(res.status).toBe(403)
    expect(mocks.validateSubjectAccess).toHaveBeenCalledWith(SUBJECT, STUDY, { require: 'clinical.author' })
    expect(fx.transactions).toBe(0)
  })

  it('pendiente → revocado, con registro y sin contenido clínico', async () => {
    sembrar({})
    const res = await DELETE(new Request('http://test/x', { method: 'DELETE' }), params())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'revoked' })
    expect(fx.phoneLinkRows[0]!['status']).toBe('revoked')
    expect(fx.audits).toHaveLength(1)
    expect(fx.audits[0]!.action).toBe('phone_link.revoke')
    expect(fx.audits[0]!.values['userId']).toBe('user_medica')
    expect(fx.audits[0]!.values['metadata']).toEqual({ purpose: 'mic', subjectId: SUBJECT, hadPayload: false })
  })

  it('con el sobre sin retirar → revoca y destruye el contenido', async () => {
    sembrar({ status: 'received', usedAt: new Date('2026-12-11T14:58:00.000Z') })
    sembrarSobre()
    const res = await DELETE(new Request('http://test/x', { method: 'DELETE' }), params())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'revoked' })
    expect(fx.payloadRows).toEqual([])
    expect(fx.audits[0]!.values['metadata']).toEqual({ purpose: 'mic', subjectId: SUBJECT, hadPayload: true })
  })

  it('revocar dos veces es lo mismo que una: idempotente, sin segundo registro', async () => {
    sembrar({ status: 'revoked' })
    const res = await DELETE(new Request('http://test/x', { method: 'DELETE' }), params())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'revoked' })
    expect(fx.audits).toEqual([])
  })

  it('lo ya retirado no se revoca → 409 con su causa exacta', async () => {
    sembrar({ status: 'consumed' })
    const res = await DELETE(new Request('http://test/x', { method: 'DELETE' }), params())
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'link_consumed' })
    expect(fx.audits).toEqual([])
  })
})
