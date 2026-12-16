import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { resetPhoneLinksFixture, fx, makePhoneLinksDbMock } from '../../../../../../../../lib/phone-links/__tests__/phone-links-db-fixture'

/**
 * GET de .../presencialidad contra la cadena REAL de descifrado (ruta →
 * presence-view → location-evidence → phi-fields), solo con la base de
 * mentira: una fila corrupta no puede tumbar la ficha (200 con «sin dato»,
 * jamás un 500) y una fila cifrada con otra clave es un 503 de configuración.
 * Complementa a route.test.ts, que prueba la ruta con la vista mockeada.
 */
const mocks = vi.hoisted(() => ({ access: vi.fn() }))

vi.mock('@ichtys/auth', () => ({
  validateSubjectAccess: mocks.access,
  handleApiError: () => new Response('Internal Server Error', { status: 500 }),
}))
vi.mock('@ichtys/db', async (importOriginal) => makePhoneLinksDbMock(await importOriginal<typeof import('@ichtys/db')>()))
vi.mock('../../../../../../../../lib/security/clinical-rate-limit', () => ({ clinicalRateLimit: async () => null }))

import { encryptPhiField } from '@ichtys/crypto'
import { GET } from '../route'

const STUDY = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '22222222-2222-4222-8222-222222222222'
const params = { params: Promise.resolve({ id: STUDY, subjectId: SUBJECT }) }
const context = { orgId: 'org-1', userId: 'user_medica', study: { id: STUDY }, subject: { id: SUBJECT } }
const pedido = () => new Request('http://test/x')
const savedKey = process.env.PHI_ENCRYPTION_KEY
const KEY = '0f1e2d3c4b5a69788796a5b4c3d2e1f0'.repeat(2)
const OTHER_KEY = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'.repeat(2)
const SEÑUELO = 'no-es-cifrado -34.6037 -58.3816'

let logged: MockInstance<typeof console.error>

/** Una fila de evidencia tal como la deja el INSERT real, con overrides. */
function sembrar(overrides: Record<string, unknown>): void {
  fx.locationEvidenceRows.push({
    id: `evid-${fx.locationEvidenceRows.length + 1}`,
    organizationId: 'org-1',
    studyId: STUDY,
    subjectId: SUBJECT,
    moment: 'consent',
    linkId: null,
    latitudeEncrypted: null,
    longitudeEncrypted: null,
    accuracyMEncrypted: null,
    missingReason: null,
    takenAt: new Date('2026-12-16T15:00:00.000Z'),
    ...overrides,
  })
}

beforeAll(() => {
  process.env.PHI_ENCRYPTION_KEY = KEY
})
afterAll(() => {
  if (savedKey === undefined) delete process.env.PHI_ENCRYPTION_KEY
  else process.env.PHI_ENCRYPTION_KEY = savedKey
})
beforeEach(() => {
  process.env.PHI_ENCRYPTION_KEY = KEY
  resetPhoneLinksFixture()
  mocks.access.mockReset().mockResolvedValue(context)
  logged = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  logged.mockRestore()
})

describe('fila corrupta (invalid_payload) — la ficha no se rompe', () => {
  it('200 con «sin dato» y el momento ilegible, jamás un 500', async () => {
    sembrar({ latitudeEncrypted: SEÑUELO, longitudeEncrypted: SEÑUELO })
    const res = await GET(pedido(), params)
    expect(res.status).toBe(200)
    const cuerpo = await res.json()
    expect(cuerpo.verdict).toBe('no_data')
    expect(cuerpo.moments.consent.result).toBe('unreadable')
  })

  it('sin coordenadas ni el texto señuelo en la respuesta', async () => {
    sembrar({ latitudeEncrypted: SEÑUELO, longitudeEncrypted: SEÑUELO })
    const text = JSON.stringify(await (await GET(pedido(), params)).json())
    expect(text).not.toContain('-34')
    expect(text).not.toContain('-58')
    expect(text).not.toContain('no-es-cifrado')
  })
})

describe('cifrada con otra clave (decryption_failed) — 503 de configuración', () => {
  const conOtraClave = (): void =>
    sembrar({
      latitudeEncrypted: encryptPhiField('-34.6037', OTHER_KEY),
      longitudeEncrypted: encryptPhiField('-58.3816', OTHER_KEY),
    })

  it('503 phi_encryption_not_configured, no un 500', async () => {
    conOtraClave()
    const res = await GET(pedido(), params)
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'phi_encryption_not_configured' })
  })

  it('el registro operativo lleva ids y código, jamás coordenadas', async () => {
    conOtraClave()
    await GET(pedido(), params)
    expect(logged.mock.calls).toEqual([
      [
        '[location-evidence] stored_position_undecryptable',
        { code: 'phi_decryption_failed', orgId: 'org-1', studyId: STUDY, subjectId: SUBJECT },
      ],
    ])
    expect(JSON.stringify(logged.mock.calls)).not.toContain('-34.6037')
    expect(JSON.stringify(logged.mock.calls)).not.toContain('-58.3816')
  })
})

/**
 * Mutaciones L-003 (sed inverso, NUNCA git checkout --), sobre
 * lib/phone-links/location-evidence.ts:
 * 1. Sacar la rama `invalid_payload`: el test de fila corrupta debe fallar
 *    porque la ruta responde 500 (handleApiError) en vez de 200.
 * 2. Sacar la rama `decryption_failed`: el test de otra clave debe fallar
 *    porque la ruta responde 500 en vez de 503 phi_encryption_not_configured.
 */
