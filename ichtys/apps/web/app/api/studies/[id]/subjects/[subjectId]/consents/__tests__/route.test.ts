import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetPhoneLinksFixture, fx, makePhoneLinksDbMock } from '../../../../../../../../lib/phone-links/__tests__/phone-links-db-fixture'
import { encryptClinicalContent } from '../../../../../../../../lib/subjects/phi-fields'
import { consentTextSha256, resolveConsentText } from '../../../../../../../../lib/phone-links/consent-text'

/**
 * GET de las constancias de lectura y conformidad (diseño v2): solo lectura de
 * la tabla inmutable (0033), entrega descifrada para la tarjeta de la cabina y
 * auditoría de la lectura (consent.viewed) sin contenido clínico. Cada rechazo
 * por su causa exacta: nada se entrega ni se audita si el acceso o el límite
 * frenan antes.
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

import { GET } from '../route'

const ORG = '33333333-3333-4333-8333-333333333333'
const STUDY = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '22222222-2222-4222-8222-222222222222'
const OTRO_SUJETO = '99999999-9999-4999-8999-999999999999'
const OTRO_ESTUDIO = '88888888-8888-4888-8888-888888888888'
const OTRA_ORG = '77777777-7777-4777-8777-777777777777'

const params = { params: Promise.resolve({ id: STUDY, subjectId: SUBJECT }) }
const context = { orgId: ORG, userId: 'user_medica', study: { id: STUDY }, subject: { id: SUBJECT } }
const leer = () => GET(new Request('http://test/x'), params)

const TRAZO = [[{ x: 12, y: 34, t: 200 }, { x: 56, y: 40, t: 260 }]]
const LIENZO = { w: 390, h: 640 }

/** Siembra una constancia del sujeto, cifrada como la escribe el servidor. */
function sembrar(receivedAt: Date, version: 'v1' | 'v0', overrides: Record<string, unknown> = {}) {
  const shown = resolveConsentText('v1')!
  const row = {
    id: crypto.randomUUID(),
    organizationId: ORG,
    studyId: STUDY,
    subjectId: SUBJECT,
    phoneLinkId: crypto.randomUUID(),
    consentTextVersion: version,
    consentTextSha256: consentTextSha256(shown.text),
    consentTextSnapshotEncrypted: encryptClinicalContent(shown.text),
    strokesEncrypted: encryptClinicalContent(JSON.stringify({ strokes: TRAZO, canvas: LIENZO })),
    payloadSha256: 'ab'.repeat(32),
    recordedAt: receivedAt,
    receivedAt,
    ...overrides,
  }
  fx.consentRows.push(row)
  return { row, shown }
}

beforeEach(() => {
  vi.clearAllMocks()
  resetPhoneLinksFixture()
  process.env.PHI_ENCRYPTION_KEY = 'a'.repeat(64)
  mocks.validateSubjectAccess.mockReset().mockResolvedValue(context)
  mocks.limit.mockReset().mockResolvedValue(null)
})
afterEach(() => {
  delete process.env.PHI_ENCRYPTION_KEY
})

describe('antes de leer la tabla', () => {
  it('sin sesión se responde 401 y no se audita ni se entrega nada', async () => {
    mocks.validateSubjectAccess.mockRejectedValue(new mocks.AccessError('sin sesión', 401))
    const res = await leer()
    expect(res.status).toBe(401)
    expect(fx.audits).toEqual([])
  })

  it('si el límite de lectura responde, se devuelve esa respuesta y no se audita la vista', async () => {
    mocks.limit.mockResolvedValue(new Response('slow down', { status: 429 }))
    const res = await leer()
    expect(res.status).toBe(429)
    expect(fx.audits).toEqual([])
  })
})

describe('la lista que ve el médico', () => {
  it('solo el alcance org+estudio+sujeto, de la más nueva a la más vieja, con el texto y el trazo descifrados', async () => {
    // Se siembran en orden cronológico (vieja primero): el GET debe invertir.
    const vieja = sembrar(new Date('2026-12-10T10:00:00.000Z'), 'v0')
    const nueva = sembrar(new Date('2026-12-11T15:30:00.000Z'), 'v1')
    // Ajenas por sujeto, estudio y organización: ninguna puede asomar.
    sembrar(new Date('2026-12-11T16:00:00.000Z'), 'v1', { subjectId: OTRO_SUJETO })
    sembrar(new Date('2026-12-11T16:00:00.000Z'), 'v1', { studyId: OTRO_ESTUDIO })
    sembrar(new Date('2026-12-11T16:00:00.000Z'), 'v1', { organizationId: OTRA_ORG })

    const res = await leer()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const answer = (await res.json()) as { consents: Array<Record<string, unknown>> }
    expect(answer.consents).toHaveLength(2)
    expect(answer.consents[0]!['id']).toBe(nueva.row.id)
    expect(answer.consents[1]!['id']).toBe(vieja.row.id)
    expect(answer.consents[0]!['text']).toBe(nueva.shown.text)
    expect(answer.consents[0]!['strokes']).toEqual(TRAZO)
    expect(answer.consents[0]!['canvas']).toEqual(LIENZO)
    expect(answer.consents[0]!['version']).toBe('v1')
    expect(answer.consents[0]!['textSha256']).toBe(consentTextSha256(nueva.shown.text))
    expect(answer.consents[0]!['receivedAt']).toBe('2026-12-11T15:30:00.000Z')
    expect(answer.consents[1]!['version']).toBe('v0')
  })

  it('sin constancias la lista es vacía (todavía no hubo lectura por teléfono)', async () => {
    const res = await leer()
    expect(res.status).toBe(200)
    const answer = (await res.json()) as { consents: unknown[] }
    expect(answer.consents).toEqual([])
  })

  it('la lectura queda auditada (consent.viewed) sin texto ni trazos', async () => {
    const nueva = sembrar(new Date('2026-12-11T15:30:00.000Z'), 'v1')
    sembrar(new Date('2026-12-10T10:00:00.000Z'), 'v0')
    await leer()
    expect(fx.audits).toHaveLength(1)
    const viewed = fx.audits[0]!
    expect(viewed.action).toBe('consent.viewed')
    expect(viewed.values['userId']).toBe('user_medica')
    expect(viewed.values['resourceType']).toBe('subject_consents')
    expect(viewed.values['metadata']).toEqual({ subjectId: SUBJECT, count: 2, versions: ['v1', 'v0'] })
    expect(JSON.stringify(viewed.values)).not.toContain(nueva.shown.text)
    expect(JSON.stringify(viewed.values)).not.toContain('strokes')
  })

  it('si el registro de la vista no se puede escribir, no se entrega la lista', async () => {
    sembrar(new Date('2026-12-11T15:30:00.000Z'), 'v1')
    fx.failAudit = true
    const res = await leer()
    expect(res.status).toBe(500)
    expect(res.headers.get('content-type')).not.toContain('application/json')
    expect(await res.text()).not.toContain('consents')
  })
})
