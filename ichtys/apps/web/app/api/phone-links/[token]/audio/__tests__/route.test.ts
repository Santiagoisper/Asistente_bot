import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetPhoneLinksFixture, fx, makePhoneLinksDbMock } from '../../../../../../lib/phone-links/__tests__/phone-links-db-fixture'
import { DICTATION_AUDIO_MAX_BYTES } from '../../../../../../lib/dictation/audio-store'
import { generatePhoneLinkToken, hashPhoneLinkToken } from '../../../../../../lib/phone-links/tokens'

/**
 * POST del audio del micrófono del teléfono (D26). Público: el token es la
 * única llave. Un solo envío por enlace; el contenido llega cifrado y NUNCA
 * queda en claro en la base. Cada rechazo se prueba por su causa exacta:
 * nada se guarda cuando algo se rechaza.
 */
const mocks = vi.hoisted(() => ({ limit: vi.fn() }))

vi.mock('@ichtys/db', async (importOriginal) => makePhoneLinksDbMock(await importOriginal<typeof import('@ichtys/db')>()))
vi.mock('../../../../../../lib/phone-links/rate-limit', () => ({ phoneLinkRateLimit: mocks.limit }))

import { POST } from '../route'

const ORG = '33333333-3333-4333-8333-333333333333'
const STUDY = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '22222222-2222-4222-8222-222222222222'
const VENCIDO = new Date('2026-12-11T14:00:00.000Z')
const VIVO = new Date('2026-12-11T16:00:00.000Z')

/** Semilla de un enlace; el reloj de las pruebas corre en las 15:00. */
function sembrar(overrides: Record<string, unknown>) {
  const token = generatePhoneLinkToken()
  const row = {
    id: 'link-1',
    organizationId: ORG,
    studyId: STUDY,
    subjectId: SUBJECT,
    purpose: 'mic',
    tokenHash: hashPhoneLinkToken(token),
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
  return { token, row }
}

const pedido = (token: string, body: BodyInit, mime = 'audio/webm') =>
  POST(new Request('http://test/x', { method: 'POST', body, headers: { 'content-type': mime } }), { params: Promise.resolve({ token }) })

const BYTES = new Uint8Array([26, 75, 31, 0, 99, 16])

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-11T15:00:00.000Z'))
  resetPhoneLinksFixture()
  mocks.limit.mockReset().mockResolvedValue(null)
  process.env.PHI_ENCRYPTION_KEY = 'a'.repeat(64)
})
afterEach(() => {
  vi.useRealTimers()
  delete process.env.PHI_ENCRYPTION_KEY
})

describe('antes de tocar la base', () => {
  it('un token que no tiene la forma de uno es como uno desconocido: 404', async () => {
    const res = await pedido('no-es-un-token', BYTES)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'link_not_found' })
    expect(fx.transactions).toBe(0)
  })

  it('si el límite de tasa responde, se devuelve esa respuesta y no se lee nada', async () => {
    mocks.limit.mockResolvedValue(new Response('slow down', { status: 429 }))
    const { token } = sembrar({})
    const res = await pedido(token, BYTES)
    expect(res.status).toBe(429)
    expect(fx.transactions).toBe(0)
    expect(fx.payloadRows).toEqual([])
  })

  it('un tipo que no es de audio → 415 con su causa exacta', async () => {
    const { token } = sembrar({})
    const res = await pedido(token, 'hola', 'text/plain')
    expect(res.status).toBe(415)
    expect(await res.json()).toEqual({ error: 'unsupported_audio_type' })
    expect(fx.transactions).toBe(0)
  })

  it('audio vacío → 400: el micrófono no mandó nada', async () => {
    const { token } = sembrar({})
    const res = await pedido(token, new Uint8Array([]))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'empty_audio' })
    expect(fx.payloadRows).toEqual([])
  })

  it('más grande que el tope → 413 y no queda nada guardado', async () => {
    const { token } = sembrar({})
    const res = await pedido(token, new Uint8Array(DICTATION_AUDIO_MAX_BYTES + 1))
    expect(res.status).toBe(413)
    expect(await res.json()).toEqual({ error: 'audio_too_large', maxBytes: DICTATION_AUDIO_MAX_BYTES })
    expect(fx.payloadRows).toEqual([])
    expect(fx.phoneLinkRows[0]!['status']).toBe('pending')
    expect(fx.audits).toEqual([])
  })
})

describe('estados muertos del enlace, cada uno con su causa exacta', () => {
  it('desconocido → 404', async () => {
    const res = await pedido(generatePhoneLinkToken(), BYTES)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'link_not_found' })
  })

  it('vencido → 410, y el toque lo marca y destruye lo que quedara del sobre', async () => {
    const { token } = sembrar({ expiresAt: VENCIDO })
    fx.payloadRows.push({ id: 'p1', linkId: 'link-1', kind: 'mic', mime: 'audio/webm', sizeBytes: 10, contentEncrypted: 'ENC:x', expiresAt: VIVO, consumedAt: null })
    const res = await pedido(token, BYTES)
    expect(res.status).toBe(410)
    expect(await res.json()).toEqual({ error: 'link_expired' })
    expect(fx.phoneLinkRows[0]!['status']).toBe('expired')
    expect(fx.payloadRows).toEqual([])
    expect(fx.audits).toHaveLength(1)
    expect(fx.audits[0]!.action).toBe('phone_link.expire')
    expect(fx.audits[0]!.values['metadata']).toMatchObject({ purpose: 'mic', reason: 'link_expired' })
    expect(fx.audits[0]!.values['userId']).toBe('phone:no-account')
  })

  it('revocado → 410 y no se toca nada', async () => {
    const { token } = sembrar({ status: 'revoked' })
    const res = await pedido(token, BYTES)
    expect(res.status).toBe(410)
    expect(await res.json()).toEqual({ error: 'link_revoked' })
    expect(fx.phoneLinkRows[0]!['status']).toBe('revoked')
    expect(fx.audits).toEqual([])
  })

  it('un enlace de constancia no acepta audio → 409 por propósito equivocado', async () => {
    const { token } = sembrar({ purpose: 'consent' })
    const res = await pedido(token, BYTES)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'purpose_mismatch' })
    expect(fx.payloadRows).toEqual([])
    expect(fx.audits).toEqual([])
  })

  it('reenvío de un enlace que ya recibió su audio → 409, sin segundo sobre', async () => {
    const { token } = sembrar({ status: 'received', usedAt: new Date('2026-12-11T14:58:00.000Z') })
    fx.payloadRows.push({ id: 'p1', linkId: 'link-1', kind: 'mic', mime: 'audio/webm', sizeBytes: 6, contentEncrypted: 'ENC:ya', expiresAt: VIVO, consumedAt: null })
    const res = await pedido(token, BYTES)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'already_uploaded' })
    expect(fx.payloadRows).toHaveLength(1)
    expect(fx.audits).toEqual([])
  })
})

describe('un envío válido', () => {
  it('202: el sobre se guarda cifrado, el enlace queda usado y todo queda registrado', async () => {
    const { token } = sembrar({})
    const res = await pedido(token, BYTES)
    expect(res.status).toBe(202)
    expect(await res.text()).toBe('')

    expect(fx.phoneLinkRows[0]!['status']).toBe('received')
    expect(fx.phoneLinkRows[0]!['usedAt']).toEqual(new Date('2026-12-11T15:00:00.000Z'))
    expect(fx.payloadRows).toHaveLength(1)
    const row = fx.payloadRows[0]!
    expect(row['linkId']).toBe('link-1')
    expect(row['kind']).toBe('mic')
    expect(row['mime']).toBe('audio/webm')
    expect(row['sizeBytes']).toBe(BYTES.byteLength)
    // No se marca retirado al llegar: consumed_at queda al default de la base (NULL).
    expect(row['consumedAt']).toBeUndefined()
    // El contenido vive cifrado: los bytes en claro no aparecen por ningún lado.
    expect(String(row['contentEncrypted'])).toMatch(/^v1:/)
    expect(JSON.stringify(row)).not.toContain(Buffer.from(BYTES).toString('base64'))
    // El sobre vence a los 15 minutos y nunca más allá del enlace (16:00).
    expect(row['expiresAt']).toEqual(new Date('2026-12-11T15:15:00.000Z'))

    expect(fx.audits).toHaveLength(1)
    expect(fx.audits[0]!.action).toBe('phone_link.upload')
    expect(fx.audits[0]!.values['userId']).toBe('phone:no-account')
    expect(fx.audits[0]!.values['metadata']).toEqual({ subjectId: SUBJECT, purpose: 'mic', mime: 'audio/webm', sizeBytes: BYTES.byteLength })
  })
})
