import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resetPhoneLinksFixture, fx, makePhoneLinksDbMock } from '../../../../../../../../lib/phone-links/__tests__/phone-links-db-fixture'
import { consentTextSha256, currentConsentText } from '../../../../../../../../lib/phone-links/consent-text'
import { hashPhoneLinkToken } from '../../../../../../../../lib/phone-links/tokens'

/**
 * POST de los enlaces por QR: quién puede crear (sesión clínica del estudio),
 * qué manda el cuerpo (solo el propósito) y qué viaja una única vez (el token
 * en claro, que a la base solo llega como hash). Cada rechazo se prueba por su
 * causa exacta: nada se escribe cuando algo se rechaza.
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
vi.mock('../../../../../../../../lib/security/clinical-rate-limit', () => ({ clinicalRateLimit: mocks.limit }))

import { POST } from '../route'

const STUDY = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '22222222-2222-4222-8222-222222222222'
const params = { params: Promise.resolve({ id: STUDY, subjectId: SUBJECT }) }
const context = { orgId: 'org-a', userId: 'user_medica', study: { id: STUDY }, subject: { id: SUBJECT } }
const pedido = (body?: string) => new Request('http://test/x', { method: 'POST', body, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  vi.clearAllMocks()
  resetPhoneLinksFixture()
  mocks.validateSubjectAccess.mockReset().mockResolvedValue(context)
  mocks.limit.mockReset().mockResolvedValue(null)
})

describe('quién puede crear un enlace', () => {
  it('sin sesión de médico se responde 401 y no se escribe nada', async () => {
    mocks.validateSubjectAccess.mockRejectedValue(new mocks.AccessError('sin sesión', 401))
    const res = await POST(pedido(JSON.stringify({ purpose: 'mic' })), params)
    expect(res.status).toBe(401)
    expect(fx.phoneLinkRows).toEqual([])
    expect(fx.audits).toEqual([])
    expect(fx.transactions).toBe(0)
  })

  it('se exige la capacidad de escribir evolución (clinical.author)', async () => {
    mocks.validateSubjectAccess.mockRejectedValue(new mocks.AccessError('sin capacidad', 403))
    const res = await POST(pedido(JSON.stringify({ purpose: 'mic' })), params)
    expect(res.status).toBe(403)
    expect(mocks.validateSubjectAccess).toHaveBeenCalledWith(SUBJECT, STUDY, { require: 'clinical.author' })
    expect(fx.phoneLinkRows).toEqual([])
    expect(fx.audits).toEqual([])
  })

  it('si el límite de pedidos responde, se devuelve esa respuesta y no se crea nada', async () => {
    mocks.limit.mockResolvedValue(new Response('slow down', { status: 429 }))
    const res = await POST(pedido(JSON.stringify({ purpose: 'mic' })), params)
    expect(res.status).toBe(429)
    expect(fx.phoneLinkRows).toEqual([])
    expect(fx.transactions).toBe(0)
  })
})

describe('qué manda el cuerpo', () => {
  it.each([
    ['propósito inexistente', { purpose: 'video' }],
    ['campo de más', { purpose: 'mic', subjectId: 'otro' }],
    ['cuerpo vacío', {}],
  ])('%s → 400 con issues acotados y nada escrito', async (_n, body) => {
    const res = await POST(pedido(JSON.stringify(body)), params)
    expect(res.status).toBe(400)
    const answer = (await res.json()) as { error: string; totalIssues: number; issues: Array<{ path: string; code: string }> }
    expect(answer.error).toBe('Cuerpo inválido')
    expect(answer.totalIssues).toBeGreaterThan(0)
    expect(answer.issues.length).toBeLessThanOrEqual(10)
    expect(fx.phoneLinkRows).toEqual([])
    expect(fx.audits).toEqual([])
  })

  it('nadie elige por el cuerpo el sujeto ni el estudio: el esquema es estricto y sale del acceso', async () => {
    const res = await POST(pedido(JSON.stringify({ purpose: 'mic', organizationId: 'org-inventada', studyId: 'estudio-inventado', subjectId: 'sujeto-inventado' })), params)
    expect(res.status).toBe(400)
    expect(fx.phoneLinkRows).toEqual([])
  })
})

describe('crear un enlace de micrófono', () => {
  it('201 con el token en claro UNA sola vez, y en la base solo su hash', async () => {
    const res = await POST(pedido(JSON.stringify({ purpose: 'mic' })), params)
    expect(res.status).toBe(201)
    const answer = (await res.json()) as { linkId: string; url: string; expiresAt: string }
    const token = answer.url.replace(/^\/m\//, '')
    expect(answer.url).toMatch(/^\/m\/[A-Za-z0-9_-]{43}$/)
    expect(fx.phoneLinkRows).toHaveLength(1)
    const row = fx.phoneLinkRows[0]!
    expect(row['tokenHash']).toBe(hashPhoneLinkToken(token))
    expect(JSON.stringify(row)).not.toContain(token)
    expect(row['organizationId']).toBe('org-a')
    expect(row['studyId']).toBe(STUDY)
    expect(row['subjectId']).toBe(SUBJECT)
    expect(row['purpose']).toBe('mic')
    expect(row['status']).toBe('pending')
    expect(row['consentTextSha256']).toBeNull()
    expect(row['createdBy']).toBe('user_medica')
    expect(answer.linkId).toBe(row['id'])
  })

  it('la creación queda registrada sin contenido clínico', async () => {
    await POST(pedido(JSON.stringify({ purpose: 'mic' })), params)
    expect(fx.audits).toHaveLength(1)
    const audit = fx.audits[0]!
    expect(audit.action).toBe('phone_link.create')
    expect(audit.values['userId']).toBe('user_medica')
    expect(audit.values['metadata']).toMatchObject({ purpose: 'mic', subjectId: SUBJECT })
  })

  it('vence a los 15 minutos de crearse (D26)', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-11T15:00:00.000Z'))
    try {
      const res = await POST(pedido(JSON.stringify({ purpose: 'mic' })), params)
      const answer = (await res.json()) as { expiresAt: string }
      expect(answer.expiresAt).toBe('2026-12-11T15:15:00.000Z')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('crear un enlace de constancia', () => {
  it('ancla la versión del texto y su huella; el texto mismo no va a la base', async () => {
    const res = await POST(pedido(JSON.stringify({ purpose: 'consent' })), params)
    expect(res.status).toBe(201)
    const row = fx.phoneLinkRows[0]!
    const current = currentConsentText()
    expect(row['purpose']).toBe('consent')
    expect(row['consentVersion']).toBe(current.version)
    expect(row['consentTextSha256']).toBe(currentConsentText().textSha256)
    expect(consentTextSha256(current.text)).toBe(row['consentTextSha256'])
    expect(JSON.stringify(row)).not.toContain(current.text.slice(0, 20))
  })

  it('emitir el QR queda auditado (consent.qr_issued) sin contenido clínico', async () => {
    const res = await POST(pedido(JSON.stringify({ purpose: 'consent' })), params)
    expect(res.status).toBe(201)
    const answer = (await res.json()) as { expiresAt: string }
    const qr = fx.audits.find((a) => a.action === 'consent.qr_issued')
    expect(qr).toBeTruthy()
    expect(qr!.values['userId']).toBe('user_medica')
    expect(qr!.values['resourceType']).toBe('phone_link')
    const meta = qr!.values['metadata'] as Record<string, unknown>
    expect(meta['subjectId']).toBe(SUBJECT)
    expect(meta['version']).toBe(currentConsentText().version)
    expect(meta['expiresAt']).toBe(answer.expiresAt)
    expect(JSON.stringify(qr!.values)).not.toContain(currentConsentText().text.slice(0, 20))
  })

  it('el enlace de micrófono NO emite la auditoría del QR de la constancia', async () => {
    await POST(pedido(JSON.stringify({ purpose: 'mic' })), params)
    expect(fx.audits).toHaveLength(1)
    expect(fx.audits[0]!.action).toBe('phone_link.create')
  })
})
