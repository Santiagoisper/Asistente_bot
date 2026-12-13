import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetPhoneLinksFixture, fx, makePhoneLinksDbMock } from '../../../../../../../../../../lib/phone-links/__tests__/phone-links-db-fixture'
import { buildAudioEnvelope, buildConsentRecord } from '../../../../../../../../../../lib/phone-links/service'
import { consentTextSha256, resolveConsentText } from '../../../../../../../../../../lib/phone-links/consent-text'

/**
 * GET de la retirada (D26): lo que envió el teléfono se entrega UNA vez y se
 * destruye en el mismo momento (R3: si el registro no se puede escribir, no se
 * entrega). El audio sale como bytes por el mismo camino del dictado; la
 * constancia sale como {text, version, textSha256, strokes, recordedAt}. Y el
 * alcance es el del acceso validado: un enlace ajeno no entrega nada.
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
vi.mock('../../../../../../../../../../lib/security/clinical-rate-limit', () => ({ clinicalRateLimit: mocks.limit }))

import { GET } from '../route'

const STUDY = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '22222222-2222-4222-8222-222222222222'
const LINK = '44444444-4444-4444-8444-444444444444'
const OTRO_ESTUDIO = '55555555-5555-4555-8555-555555555555'
const VIVO = new Date('2026-12-11T16:00:00.000Z')

const context = { orgId: 'org-a', userId: 'user_medica', study: { id: STUDY }, subject: { id: SUBJECT } }
const BYTES = new Uint8Array([26, 75, 31, 0, 99, 16])
const STROKES = [[{ x: 10, y: 20, t: 100 }, { x: 30, y: 25, t: 180 }]]
const CANVAS = { w: 390, h: 640 }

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

/** Un enlace usado, con su sobre de audio listo para retirar. */
function sembrarRecibido(overrides: Record<string, unknown> = {}) {
  const row = sembrar({ status: 'received', usedAt: new Date('2026-12-11T14:58:00.000Z'), ...overrides })
  const envelope = buildAudioEnvelope(BYTES)
  fx.payloadRows.push({
    id: 'p1',
    linkId: LINK,
    kind: 'mic',
    mime: 'audio/webm',
    sizeBytes: envelope.sizeBytes,
    contentEncrypted: envelope.contentEncrypted,
    expiresAt: new Date('2026-12-11T15:15:00.000Z'),
    consumedAt: null,
  })
  return { row, envelope }
}

const retirar = () => GET(new Request('http://test/x'), { params: Promise.resolve({ id: STUDY, subjectId: SUBJECT, linkId: LINK }) })

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-11T15:00:00.000Z'))
  resetPhoneLinksFixture()
  mocks.validateSubjectAccess.mockReset().mockResolvedValue(context)
  mocks.limit.mockReset().mockResolvedValue(null)
  process.env.PHI_ENCRYPTION_KEY = 'a'.repeat(64)
})
afterEach(() => {
  vi.useRealTimers()
  delete process.env.PHI_ENCRYPTION_KEY
})

describe('antes de tocar el contenido', () => {
  it('sin sesión de médico → 401 y no se lee nada', async () => {
    mocks.validateSubjectAccess.mockRejectedValue(new mocks.AccessError('sin sesión', 401))
    const res = await retirar()
    expect(res.status).toBe(401)
    expect(fx.transactions).toBe(0)
  })

  it('si el límite responde, se devuelve esa respuesta y el sobre queda intacto', async () => {
    sembrarRecibido()
    mocks.limit.mockResolvedValue(new Response('slow down', { status: 429 }))
    const res = await retirar()
    expect(res.status).toBe(429)
    expect(fx.payloadRows).toHaveLength(1)
    expect(fx.transactions).toBe(0)
  })

  it('un linkId sin forma de UUID → 404 sin llegar a la base', async () => {
    const res = await GET(new Request('http://test/x'), { params: Promise.resolve({ id: STUDY, subjectId: SUBJECT, linkId: 'no-un-uuid' }) })
    expect(res.status).toBe(404)
    expect(fx.transactions).toBe(0)
  })
})

describe('estados que no entregan, cada uno con su causa exacta', () => {
  it('el teléfono todavía no mandó nada → 404 payload_not_found', async () => {
    sembrar({})
    const res = await retirar()
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'payload_not_found' })
    expect(fx.audits).toEqual([])
  })

  it('ya fue retirado → 409 payload_consumed, y no queda nada para dar', async () => {
    sembrar({ status: 'consumed' })
    const res = await retirar()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'payload_consumed' })
    expect(fx.audits).toEqual([])
  })

  it('llegó pero venció sin retirarlo → 410: el contenido se destruye y queda registrado', async () => {
    sembrarRecibido()
    fx.payloadRows[0]!['expiresAt'] = new Date('2026-12-11T14:45:00.000Z')
    const res = await retirar()
    expect(res.status).toBe(410)
    expect(await res.json()).toEqual({ error: 'payload_expired' })
    expect(fx.payloadRows).toEqual([])
    expect(fx.phoneLinkRows[0]!['status']).toBe('expired')
    expect(fx.audits).toHaveLength(1)
    expect(fx.audits[0]!.action).toBe('phone_link.expire')
    expect(fx.audits[0]!.values['metadata']).toMatchObject({ purpose: 'mic', reason: 'payload_expired' })
    expect(fx.audits[0]!.values['userId']).toBe('user_medica')
  })

  it('enlace de OTRA organización → 404: ni confirmar que existe, ni entregar nada', async () => {
    sembrarRecibido({ organizationId: 'org-b' })
    const res = await retirar()
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'link_not_found' })
    // El sobre queda intacto: no se leyó ni se destruyó nada del otro lado de la pared.
    expect(fx.payloadRows).toHaveLength(1)
    expect(fx.payloadRows[0]!['contentEncrypted']).not.toBeNull()
    expect(fx.phoneLinkRows[0]!['status']).toBe('received')
    expect(fx.audits).toEqual([])
  })

  it('enlace de OTRO estudio (misma organización) → 404 y el sobre intacto', async () => {
    sembrarRecibido({ studyId: OTRO_ESTUDIO })
    const res = await retirar()
    expect(res.status).toBe(404)
    expect(fx.payloadRows).toHaveLength(1)
    expect(fx.audits).toEqual([])
  })

  it('sin la clave de cifrado configurada → 503 y el sobre queda intacto', async () => {
    sembrarRecibido()
    delete process.env.PHI_ENCRYPTION_KEY
    const res = await retirar()
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'phi_encryption_not_configured' })
    expect(fx.payloadRows[0]!['contentEncrypted']).not.toBeNull()
    expect(fx.payloadRows[0]!['consumedAt']).toBeNull()
    expect(fx.phoneLinkRows[0]!['status']).toBe('received')
    expect(fx.audits).toEqual([])
  })
})

describe('la entrega', () => {
  it('el audio sale como bytes, con sus cabeceras, y el contenido se destruye al entregarlo', async () => {
    sembrarRecibido()
    const res = await retirar()
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('audio/webm')
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(BYTES)

    const row = fx.payloadRows[0]!
    expect(row['contentEncrypted']).toBeNull()
    expect(row['consumedAt']).toEqual(new Date('2026-12-11T15:00:00.000Z'))
    expect(fx.phoneLinkRows[0]!['status']).toBe('consumed')
    expect(fx.audits).toHaveLength(1)
    expect(fx.audits[0]!.action).toBe('phone_link.consume')
    expect(fx.audits[0]!.values['userId']).toBe('user_medica')
    expect(fx.audits[0]!.values['metadata']).toEqual({ subjectId: SUBJECT, purpose: 'mic', kind: 'mic', sizeBytes: BYTES.byteLength })
  })

  it('es UNA sola: la segunda retirada ya no encuentra contenido → 409', async () => {
    sembrarRecibido()
    expect((await retirar()).status).toBe(200)
    const segunda = await retirar()
    expect(segunda.status).toBe(409)
    expect(await segunda.json()).toEqual({ error: 'payload_consumed' })
    expect(fx.audits).toHaveLength(1)
  })

  it('la constancia sale como se guardó: el TEXTO DEL SERVIDOR, su huella, el trazo y cuándo', async () => {
    const shown = resolveConsentText('v1')!
    sembrar({ purpose: 'consent', status: 'received', usedAt: new Date('2026-12-11T14:58:00.000Z'), consentVersion: 'v1', consentTextSha256: consentTextSha256(shown.text) })
    const record = buildConsentRecord(
      fx.phoneLinkRows[0]! as Parameters<typeof buildConsentRecord>[0],
      true,
      STROKES,
      CANVAS,
      new Date('2026-12-11T14:58:30.000Z'),
    )
    fx.payloadRows.push({
      id: 'p1',
      linkId: LINK,
      kind: 'consent',
      mime: 'application/json',
      sizeBytes: record.sizeBytes,
      contentEncrypted: record.contentEncrypted,
      expiresAt: new Date('2026-12-11T15:15:00.000Z'),
      consumedAt: null,
    })

    const res = await retirar()
    expect(res.status).toBe(200)
    const answer = (await res.json()) as Record<string, unknown>
    expect(Object.keys(answer).sort()).toEqual(['recordedAt', 'strokes', 'text', 'textSha256', 'version'])
    expect(answer['text']).toBe(shown.text)
    expect(answer['version']).toBe('v1')
    expect(answer['textSha256']).toBe(consentTextSha256(shown.text))
    expect(answer['strokes']).toEqual(STROKES)
    expect(answer['recordedAt']).toBe('2026-12-11T14:58:30.000Z')
    expect(fx.payloadRows[0]!['contentEncrypted']).toBeNull()
    expect(fx.audits).toHaveLength(1)
    expect(fx.audits[0]!.values['metadata']).toEqual({ subjectId: SUBJECT, purpose: 'consent', kind: 'consent', sizeBytes: record.sizeBytes })
  })
})
