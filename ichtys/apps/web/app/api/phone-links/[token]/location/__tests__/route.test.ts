import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetPhoneLinksFixture, fx, makePhoneLinksDbMock } from '../../../../../../lib/phone-links/__tests__/phone-links-db-fixture'
import { decryptClinicalContent } from '../../../../../../lib/subjects/phi-fields'
import { generatePhoneLinkToken, hashPhoneLinkToken } from '../../../../../../lib/phone-links/tokens'

/**
 * POST de la evidencia de ubicación al iniciar la grabación (D26). Público por
 * token; NO consume el enlace (peek): un enlace que ya recibió su audio sigue
 * aceptándola. La ubicación es SOLO evidencia — pero cada rechazo de RUTA sí
 * tiene su causa exacta, y lo que se guarda va cifrado (R5) y sin coordenadas
 * en la auditoría (R3).
 */
const mocks = vi.hoisted(() => ({ limit: vi.fn() }))

vi.mock('@ichtys/db', async (importOriginal) => makePhoneLinksDbMock(await importOriginal<typeof import('@ichtys/db')>()))
vi.mock('../../../../../../lib/phone-links/rate-limit', () => ({ phoneLinkRateLimit: mocks.limit }))

import { POST } from '../route'

const ORG = '33333333-3333-4333-8333-333333333333'
const STUDY = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '22222222-2222-4222-8222-222222222222'
const VIVO = new Date('2026-12-11T16:00:00.000Z')

/** Semilla de un enlace de micrófono; el reloj corre en las 15:00. */
function sembrar(overrides: Record<string, unknown>) {
  const token = generatePhoneLinkToken()
  fx.phoneLinkRows.push({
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
  })
  return { token }
}

const POSICION = { latitude: -34.601, longitude: -58.382, accuracyM: 18 }
const pedido = (token: string, body: string) =>
  POST(new Request('http://test/x', { method: 'POST', body, headers: { 'content-type': 'application/json' } }), { params: Promise.resolve({ token }) })
const pedidoValido = (token: string) => pedido(token, JSON.stringify(POSICION))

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
    const res = await pedidoValido('no-es-un-token')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'link_not_found' })
    expect(fx.transactions).toBe(0)
  })

  it('si el límite de tasa responde, se devuelve esa respuesta y no se lee nada', async () => {
    mocks.limit.mockResolvedValue(new Response('slow down', { status: 429 }))
    const { token } = sembrar({})
    const res = await pedidoValido(token)
    expect(res.status).toBe(429)
    expect(fx.transactions).toBe(0)
    expect(fx.locationEvidenceRows).toEqual([])
  })

  it.each([
    ['latitud imposible', { latitude: 91, longitude: -58 }],
    ['longitud imposible', { latitude: -34, longitude: 181 }],
    ['posición Y motivo juntos', { ...POSICION, missingReason: 'denied' }],
    ['solo latitud', { latitude: -34 }],
    ['motivo que no existe', { missingReason: 'porque_quiero' }],
    ['campo de más', { ...POSICION, quien: 'el medico' }],
  ])('%s → 400 con issues y nada escrito', async (_n, body) => {
    const { token } = sembrar({})
    const res = await pedido(token, JSON.stringify(body))
    expect(res.status).toBe(400)
    const answer = (await res.json()) as { error: string; totalIssues: number }
    expect(answer.error).toBe('Cuerpo inválido')
    expect(answer.totalIssues).toBeGreaterThan(0)
    expect(fx.locationEvidenceRows).toEqual([])
    expect(fx.audits).toEqual([])
  })

  it('JSON roto → 400 y nada escrito', async () => {
    const { token } = sembrar({})
    const res = await pedido(token, '{ "roto": ')
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Cuerpo inválido' })
    expect(fx.locationEvidenceRows).toEqual([])
  })
})

describe('estados del enlace, cada uno con su causa exacta', () => {
  it('desconocido → 404', async () => {
    const res = await pedidoValido(generatePhoneLinkToken())
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'link_not_found' })
  })

  it('vencido por reloj → 410 SIN consumir ni marcar: el peek no escribe', async () => {
    const { token } = sembrar({ expiresAt: new Date('2026-12-11T14:00:00.000Z') })
    const res = await pedidoValido(token)
    expect(res.status).toBe(410)
    expect(await res.json()).toEqual({ error: 'link_expired' })
    expect(fx.phoneLinkRows[0]!['status']).toBe('pending')
    expect(fx.locationEvidenceRows).toEqual([])
    expect(fx.audits).toEqual([])
  })

  it('revocado → 410', async () => {
    const { token } = sembrar({ status: 'revoked' })
    const res = await pedidoValido(token)
    expect(res.status).toBe(410)
    expect(await res.json()).toEqual({ error: 'link_revoked' })
  })

  it('un enlace de consentimiento no usa esta ruta → 409 por propósito equivocado', async () => {
    const { token } = sembrar({ purpose: 'consent' })
    const res = await pedidoValido(token)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'purpose_mismatch' })
    expect(fx.locationEvidenceRows).toEqual([])
    expect(fx.audits).toEqual([])
  })

  it('un enlace que YA recibió su audio SIGUE aceptando la evidencia → 202 (no consume)', async () => {
    const { token } = sembrar({ status: 'received', usedAt: new Date('2026-12-11T14:58:00.000Z') })
    const res = await pedidoValido(token)
    expect(res.status).toBe(202)
    expect(fx.locationEvidenceRows).toHaveLength(1)
  })
})

describe('un envío válido', () => {
  it('202: guarda la posición CIFRADA campo a campo, momento recording, hora del servidor', async () => {
    const { token } = sembrar({})
    const res = await pedidoValido(token)
    expect(res.status).toBe(202)
    expect(await res.text()).toBe('')

    expect(fx.locationEvidenceRows).toHaveLength(1)
    const row = fx.locationEvidenceRows[0]!
    expect(row['organizationId']).toBe(ORG)
    expect(row['studyId']).toBe(STUDY)
    expect(row['subjectId']).toBe(SUBJECT)
    expect(row['moment']).toBe('recording')
    expect(row['linkId']).toBe('link-1')
    expect(row['missingReason']).toBeNull()
    expect(row['takenAt']).toEqual(new Date('2026-12-11T15:00:00.000Z'))
    // Cifrada (R5): prefijo del sobre y descifrado fiel por campo.
    expect(String(row['latitudeEncrypted'])).toMatch(/^v1:/)
    expect(decryptClinicalContent(String(row['latitudeEncrypted']))).toBe('-34.601')
    expect(decryptClinicalContent(String(row['longitudeEncrypted']))).toBe('-58.382')
    expect(decryptClinicalContent(String(row['accuracyMEncrypted']))).toBe('18')

    // Auditoría: ids, momento y etiqueta cerrada — NADA de coordenadas.
    expect(fx.audits).toHaveLength(1)
    const audit = fx.audits[0]!
    expect(audit.action).toBe('location_evidence.recorded')
    expect(audit.values['userId']).toBe('phone:no-account')
    const meta = audit.values['metadata'] as Record<string, unknown>
    expect(meta['linkId']).toBe('link-1')
    expect(meta['moment']).toBe('recording')
    expect(meta['result']).toBe('position')
    expect(JSON.stringify(meta)).not.toContain('-34.601')
    expect(JSON.stringify(meta)).not.toContain('-58.382')
  })

  it('202 con motivo de ausencia: columnas de posición en null y la etiqueta del motivo', async () => {
    const { token } = sembrar({})
    const res = await pedido(token, JSON.stringify({ missingReason: 'denied' }))
    expect(res.status).toBe(202)
    expect(fx.locationEvidenceRows).toHaveLength(1)
    const row = fx.locationEvidenceRows[0]!
    expect(row['latitudeEncrypted']).toBeNull()
    expect(row['longitudeEncrypted']).toBeNull()
    expect(row['accuracyMEncrypted']).toBeNull()
    expect(row['missingReason']).toBe('denied')
    expect(fx.audits[0]!.values['metadata']).toMatchObject({ result: 'denied', moment: 'recording' })
  })

  it('sin clave de cifrado y con posición → 503, sin media fila', async () => {
    delete process.env.PHI_ENCRYPTION_KEY
    const { token } = sembrar({})
    const res = await pedidoValido(token)
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'phi_encryption_not_configured' })
    expect(fx.locationEvidenceRows).toEqual([])
    expect(fx.audits).toEqual([])
  })
})

/**
 * Mutaciones L-003 (revertir con sed/perl inverso, NUNCA git checkout --):
 * 1. Sacar el chequeo `link.purpose !== 'mic'`: el test de propósito debe fallar.
 * 2. Rechazar status 'received' (como audio): el test de received-acepta debe fallar.
 * 3. `moment: 'recording'` → `'consent'`: los tests de momento deben fallar.
 * 4. Guardar `String(input.position.latitude)` sin cifrar: los tests de v1:/descifrado y 503 deben fallar.
 */
