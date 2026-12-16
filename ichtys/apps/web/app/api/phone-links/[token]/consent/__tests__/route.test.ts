import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetPhoneLinksFixture, fx, makePhoneLinksDbMock } from '../../../../../../lib/phone-links/__tests__/phone-links-db-fixture'
import { decryptClinicalContent } from '../../../../../../lib/subjects/phi-fields'
import { consentTextSha256, resolveConsentText } from '../../../../../../lib/phone-links/consent-text'
import { generatePhoneLinkToken, hashPhoneLinkToken } from '../../../../../../lib/phone-links/tokens'

/**
 * POST de la constancia de lectura y conformidad (D26). Público: el token es
 * la única llave. El teléfono manda el «Estoy de acuerdo» y el trazo del dedo;
 * el TEXTO no lo manda: el servidor guarda el que él mismo mostró (el anclado
 * al crear), con su huella y su versión. Cada rechazo por su causa exacta.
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

/** Semilla de un enlace de constancia con el texto real anclado; el reloj corre en las 15:00. */
function sembrar(overrides: Record<string, unknown>) {
  const token = generatePhoneLinkToken()
  const shown = resolveConsentText('v1')!
  const row = {
    id: 'link-1',
    organizationId: ORG,
    studyId: STUDY,
    subjectId: SUBJECT,
    purpose: 'consent',
    tokenHash: hashPhoneLinkToken(token),
    status: 'pending',
    consentTextSha256: consentTextSha256(shown.text),
    consentVersion: 'v1',
    createdBy: 'user_medica',
    createdAt: new Date('2026-12-11T14:59:00.000Z'),
    expiresAt: VIVO,
    usedAt: null,
    ...overrides,
  }
  fx.phoneLinkRows.push(row)
  return { token, row, shown }
}

const CONSENT_BODY = { accepted: true, strokes: [[{ x: 10, y: 20, t: 100 }, { x: 30, y: 25, t: 180 }]], canvas: { w: 390, h: 640 } }
const pedido = (token: string, body: string) =>
  POST(new Request('http://test/x', { method: 'POST', body, headers: { 'content-type': 'application/json' } }), { params: Promise.resolve({ token }) })
const pedidoValido = (token: string) => pedido(token, JSON.stringify(CONSENT_BODY))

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
    expect(fx.payloadRows).toEqual([])
  })

  it('un cuerpo más grande que el tope → 413 sin leerlo como JSON', async () => {
    const { token } = sembrar({})
    const res = await pedido(token, 'x'.repeat(650 * 1024))
    expect(res.status).toBe(413)
    expect(await res.json()).toEqual({ error: 'consent_too_large' })
    expect(fx.payloadRows).toEqual([])
  })

  it.each([
    ['sin el «Estoy de acuerdo»', { ...CONSENT_BODY, accepted: false }],
    ['campo de más', { ...CONSENT_BODY, quien: 'el paciente' }],
    ['sin el trazo del dedo', { accepted: true, canvas: CONSENT_BODY.canvas }],
  ])('%s → 400 con issues acotados y nada escrito', async (_n, body) => {
    const { token } = sembrar({})
    const res = await pedido(token, JSON.stringify(body))
    expect(res.status).toBe(400)
    const answer = (await res.json()) as { error: string; totalIssues: number; issues: Array<{ path: string; code: string }> }
    expect(answer.error).toBe('Cuerpo inválido')
    expect(answer.totalIssues).toBeGreaterThan(0)
    expect(answer.issues.length).toBeLessThanOrEqual(10)
    expect(fx.payloadRows).toEqual([])
    expect(fx.audits).toEqual([])
  })

  it('JSON roto → 400 y nada escrito', async () => {
    const { token } = sembrar({})
    const res = await pedido(token, '{ "roto": ')
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Cuerpo inválido' })
    expect(fx.payloadRows).toEqual([])
    expect(fx.audits).toEqual([])
  })
})

describe('estados muertos del enlace, cada uno con su causa exacta', () => {
  it('desconocido → 404', async () => {
    const res = await pedidoValido(generatePhoneLinkToken())
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'link_not_found' })
  })

  it('vencido → 410, y el toque lo marca y destruye lo que quedara del sobre', async () => {
    const { token } = sembrar({ expiresAt: VENCIDO })
    const res = await pedidoValido(token)
    expect(res.status).toBe(410)
    expect(await res.json()).toEqual({ error: 'link_expired' })
    expect(fx.phoneLinkRows[0]!['status']).toBe('expired')
    expect(fx.audits).toHaveLength(1)
    expect(fx.audits[0]!.action).toBe('phone_link.expire')
    expect(fx.audits[0]!.values['metadata']).toMatchObject({ reason: 'link_expired' })
  })

  it('revocado → 410 y no se toca nada', async () => {
    const { token } = sembrar({ status: 'revoked' })
    const res = await pedidoValido(token)
    expect(res.status).toBe(410)
    expect(await res.json()).toEqual({ error: 'link_revoked' })
    expect(fx.audits).toEqual([])
  })

  it('un enlace de micrófono no acepta constancias → 409 por propósito equivocado', async () => {
    const { token } = sembrar({ purpose: 'mic' })
    const res = await pedidoValido(token)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'purpose_mismatch' })
    expect(fx.payloadRows).toEqual([])
    expect(fx.audits).toEqual([])
  })

  it('reenvío de un enlace que ya recibió su constancia → 409, sin segundo sobre', async () => {
    const { token } = sembrar({ status: 'received', usedAt: new Date('2026-12-11T14:58:00.000Z') })
    const res = await pedidoValido(token)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'already_uploaded' })
    expect(fx.payloadRows).toEqual([])
    expect(fx.audits).toEqual([])
  })

  it('el texto del servidor ya no es el que se mostró → 409: la conformidad vale sobre lo mostrado', async () => {
    const { token } = sembrar({ consentTextSha256: 'deadbeef'.repeat(8) })
    const res = await pedidoValido(token)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'consent_text_changed' })
    expect(fx.payloadRows).toEqual([])
    expect(fx.audits).toEqual([])
  })
})

describe('un envío válido', () => {
  it('202: el sobre guarda el TEXTO DEL SERVIDOR (no el del teléfono), con su huella y el trazo', async () => {
    const { token, shown } = sembrar({})
    const res = await pedidoValido(token)
    expect(res.status).toBe(202)
    expect(await res.text()).toBe('')

    expect(fx.phoneLinkRows[0]!['status']).toBe('received')
    expect(fx.phoneLinkRows[0]!['usedAt']).toEqual(new Date('2026-12-11T15:00:00.000Z'))
    expect(fx.payloadRows).toHaveLength(1)
    const row = fx.payloadRows[0]!
    expect(row['kind']).toBe('consent')
    expect(row['mime']).toBe('application/json')
    expect(String(row['contentEncrypted'])).toMatch(/^v1:/)
    expect(row['expiresAt']).toEqual(new Date('2026-12-11T15:15:00.000Z'))

    const record = JSON.parse(decryptClinicalContent(String(row['contentEncrypted']))) as Record<string, unknown>
    expect(record['text']).toBe(shown.text)
    expect(record['version']).toBe('v1')
    expect(record['textSha256']).toBe(consentTextSha256(shown.text))
    expect(record['accepted']).toBe(true)
    expect(record['strokes']).toEqual(CONSENT_BODY.strokes)
    expect(record['canvas']).toEqual(CONSENT_BODY.canvas)
    expect(record['recordedAt']).toBe('2026-12-11T15:00:00.000Z')

    // La copia durable (diseño v2): queda guardada AL RECIBIR, en la misma transacción.
    expect(fx.consentRows).toHaveLength(1)
    const durable = fx.consentRows[0]!
    expect(durable['organizationId']).toBe(ORG)
    expect(durable['studyId']).toBe(STUDY)
    expect(durable['subjectId']).toBe(SUBJECT)
    expect(durable['phoneLinkId']).toBe('link-1')
    expect(durable['consentTextVersion']).toBe('v1')
    expect(durable['consentTextSha256']).toBe(consentTextSha256(shown.text))
    // El texto guardado se descifra y coincide con el texto anclado (huella igual).
    expect(decryptClinicalContent(String(durable['consentTextSnapshotEncrypted']))).toBe(shown.text)
    // Los trazos van aparte, cifrados, con su lienzo.
    const trazo = JSON.parse(decryptClinicalContent(String(durable['strokesEncrypted']))) as Record<string, unknown>
    expect(trazo['strokes']).toEqual(CONSENT_BODY.strokes)
    expect(trazo['canvas']).toEqual(CONSENT_BODY.canvas)
    // La huella del paquete cifrado del sobre de transporte.
    const { createHash } = await import('node:crypto')
    expect(durable['payloadSha256']).toBe(createHash('sha256').update(String(row['contentEncrypted']), 'utf8').digest('hex'))
    expect(durable['recordedAt']).toEqual(new Date('2026-12-11T15:00:00.000Z'))
    expect(durable['receivedAt']).toEqual(new Date('2026-12-11T15:00:00.000Z'))

    expect(fx.audits).toHaveLength(2)
    const upload = fx.audits.find((a) => a.action === 'phone_link.upload')
    expect(upload).toBeTruthy()
    expect(upload!.values['userId']).toBe('phone:no-account')
    expect(upload!.values['metadata']).toEqual({ subjectId: SUBJECT, purpose: 'consent', version: 'v1', sizeBytes: row['sizeBytes'] })
    // La auditoría de la constancia guardada no lleva texto ni trazos (diseño v2).
    const recorded = fx.audits.find((a) => a.action === 'consent.recorded')
    expect(recorded).toBeTruthy()
    expect(recorded!.values['resourceType']).toBe('subject_consent')
    expect(recorded!.values['resourceId']).toBe(durable['id'])
    const recordedMeta = recorded!.values['metadata'] as Record<string, unknown>
    expect(recordedMeta['subjectId']).toBe(SUBJECT)
    expect(recordedMeta['linkId']).toBe('link-1')
    expect(recordedMeta['version']).toBe('v1')
    expect(recordedMeta['textSha256']).toBe(consentTextSha256(shown.text))
    expect(recordedMeta['payloadSha256']).toBe(durable['payloadSha256'])
    expect(recordedMeta['sizeBytes']).toBe(row['sizeBytes'])
    expect(JSON.stringify(recordedMeta)).not.toContain(shown.text)
    expect(JSON.stringify(recordedMeta)).not.toContain('strokes')
  })
})

describe('la ubicación que llega con la constancia (D26)', () => {
  it('con posición: se guarda CIFRADA en la misma transacción, momento consent, etiqueta cerrada', async () => {
    const { token } = sembrar({})
    const res = await pedido(token, JSON.stringify({ ...CONSENT_BODY, location: { latitude: -34.6, longitude: -58.38, accuracyM: 12 } }))
    expect(res.status).toBe(202)

    expect(fx.locationEvidenceRows).toHaveLength(1)
    const row = fx.locationEvidenceRows[0]!
    expect(row['moment']).toBe('consent')
    expect(row['linkId']).toBe('link-1')
    expect(row['subjectId']).toBe(SUBJECT)
    expect(row['missingReason']).toBeNull()
    expect(String(row['latitudeEncrypted'])).toMatch(/^v1:/)
    expect(decryptClinicalContent(String(row['latitudeEncrypted']))).toBe('-34.6')
    expect(decryptClinicalContent(String(row['longitudeEncrypted']))).toBe('-58.38')
    expect(decryptClinicalContent(String(row['accuracyMEncrypted']))).toBe('12')

    const recorded = fx.audits.find((a) => a.action === 'consent.recorded')
    expect(recorded!.values['metadata']).toMatchObject({ locationEvidence: 'position' })
  })

  it('con motivo de ausencia: la constancia se registra IGUAL y la fila lleva el motivo', async () => {
    const { token } = sembrar({})
    const res = await pedido(token, JSON.stringify({ ...CONSENT_BODY, location: { missingReason: 'no_signal' } }))
    expect(res.status).toBe(202)
    expect(fx.consentRows).toHaveLength(1)
    expect(fx.locationEvidenceRows).toHaveLength(1)
    expect(fx.locationEvidenceRows[0]!['missingReason']).toBe('no_signal')
    expect(fx.locationEvidenceRows[0]!['latitudeEncrypted']).toBeNull()
    expect(fx.audits.find((a) => a.action === 'consent.recorded')!.values['metadata']).toMatchObject({ locationEvidence: 'no_signal' })
  })

  it('sin campo location (teléfono viejo): constancia normal y NINGUNA fila de evidencia', async () => {
    const { token } = sembrar({})
    const res = await pedidoValido(token)
    expect(res.status).toBe(202)
    expect(fx.consentRows).toHaveLength(1)
    expect(fx.locationEvidenceRows).toEqual([])
    expect(fx.audits.find((a) => a.action === 'consent.recorded')!.values['metadata']).toMatchObject({ locationEvidence: 'not_sent' })
  })

  it('posición inválida (91°) → 400 y la constancia NO se registra entera', async () => {
    const { token } = sembrar({})
    const res = await pedido(token, JSON.stringify({ ...CONSENT_BODY, location: { latitude: 91, longitude: -58 } }))
    expect(res.status).toBe(400)
    expect(fx.consentRows).toEqual([])
    expect(fx.locationEvidenceRows).toEqual([])
    expect(fx.payloadRows).toEqual([])
  })
})

/**
 * Mutaciones L-003 del bloque de ubicación (sed/perl inverso, NUNCA git checkout --):
 * 1. `moment: 'consent'` → `'recording'` en la ruta: los tests de momento deben fallar.
 * 2. Sacar el insert de insertLocationEvidence: los tests con location deben fallar.
 */
