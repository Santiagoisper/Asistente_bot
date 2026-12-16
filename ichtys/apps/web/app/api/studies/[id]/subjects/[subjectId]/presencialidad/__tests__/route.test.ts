import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * GET de .../presencialidad (D26): los mismos permisos que la ficha (leer al
 * sujeto), la vista sin coordenadas en la respuesta, y degradación 503 mientras
 * la migración 0038 no esté aplicada o falte la clave de cifrado. Cada rechazo
 * por su causa exacta.
 */
const mocks = vi.hoisted(() => {
  class MockAccessError extends Error {
    constructor(message: string, readonly status: 401 | 403 | 404) {
      super(message)
    }
  }
  return { AccessError: MockAccessError, validateSubjectAccess: vi.fn(), limit: vi.fn(), view: vi.fn() }
})

vi.mock('@ichtys/auth', () => ({
  validateSubjectAccess: mocks.validateSubjectAccess,
  handleApiError: (err: unknown) =>
    err instanceof mocks.AccessError ? new Response('denied', { status: err.status }) : new Response('Internal Server Error', { status: 500 }),
}))
vi.mock('../../../../../../../../lib/security/clinical-rate-limit', () => ({ clinicalRateLimit: mocks.limit }))
vi.mock('../../../../../../../../lib/phone-links/presence-view', () => ({ presenceViewForSubject: mocks.view }))

import { GET } from '../route'

const STUDY = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '22222222-2222-4222-8222-222222222222'
const params = { params: Promise.resolve({ id: STUDY, subjectId: SUBJECT }) }
const context = { orgId: 'org-1', userId: 'user_medica', study: { id: STUDY }, subject: { id: SUBJECT } }
const SCOPE = { orgId: 'org-1', studyId: STUDY, subjectId: SUBJECT }
const pedido = () => new Request('http://test/x')

const VISTA = {
  verdict: 'verified',
  distanceM: 29,
  thresholdM: 122,
  missing: null,
  moments: {
    consent: { registered: true, takenAt: '2026-12-16T15:00:00.000Z', result: 'position' },
    recording: { registered: true, takenAt: '2026-12-16T15:04:00.000Z', result: 'position' },
  },
} as const

beforeEach(() => {
  vi.clearAllMocks()
  mocks.validateSubjectAccess.mockReset().mockResolvedValue(context)
  mocks.limit.mockReset().mockResolvedValue(null)
  mocks.view.mockReset().mockResolvedValue(VISTA)
})

describe('quién puede', () => {
  it('leer pide exactamente lo mismo que la ficha (validateSubjectAccess sin require); sin acceso no se arma la vista', async () => {
    mocks.validateSubjectAccess.mockRejectedValue(new mocks.AccessError('no', 403))
    const res = await GET(pedido(), params)
    expect(res.status).toBe(403)
    expect(mocks.validateSubjectAccess).toHaveBeenLastCalledWith(SUBJECT, STUDY)
    expect(mocks.view).not.toHaveBeenCalled()
  })

  it('un 404 del acceso (sujeto ajeno al estudio) es un 404, no un 500', async () => {
    mocks.validateSubjectAccess.mockRejectedValue(new mocks.AccessError('no', 404))
    expect((await GET(pedido(), params)).status).toBe(404)
  })
})

describe('GET', () => {
  it('200 con el alcance del acceso, sin caché y SIN coordenadas en el cuerpo', async () => {
    const res = await GET(pedido(), params)
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(mocks.limit).toHaveBeenCalledWith('record_read', expect.objectContaining({ orgId: 'org-1', userId: 'user_medica', studyId: STUDY }))
    expect(mocks.view).toHaveBeenCalledWith(SCOPE)
    const cuerpo = await res.json()
    expect(cuerpo).toEqual(VISTA)
    const serializado = JSON.stringify(cuerpo)
    expect(serializado).not.toContain('latitude')
    expect(serializado).not.toContain('longitude')
    expect(serializado).not.toContain('-34')
    expect(serializado).not.toContain('-58')
  })

  it('si el límite de tasa responde, se devuelve esa respuesta y no se lee nada', async () => {
    mocks.limit.mockResolvedValue(new Response('slow down', { status: 429 }))
    const res = await GET(pedido(), params)
    expect(res.status).toBe(429)
    expect(mocks.view).not.toHaveBeenCalled()
  })
})

describe('degradación', () => {
  it('sin clave de cifrado → 503 phi_encryption_not_configured', async () => {
    const error = Object.assign(new Error('sin clave'), { name: 'PhiConfigError' })
    mocks.view.mockRejectedValue(error)
    const res = await GET(pedido(), params)
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'phi_encryption_not_configured' })
  })

  it('tabla location_evidence sin aplicar (42P01 en cause) → 503 location_evidence_not_ready', async () => {
    const error = Object.assign(new Error('failed query'), { cause: Object.assign(new Error('no existe'), { code: '42P01' }) })
    mocks.view.mockRejectedValue(error)
    const res = await GET(pedido(), params)
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'location_evidence_not_ready' })
  })

  it('cualquier otro error va al manejo estándar (500)', async () => {
    mocks.view.mockRejectedValue(new Error('boom'))
    expect((await GET(pedido(), params)).status).toBe(500)
  })
})

/**
 * Mutaciones L-003 (sed inverso, NUNCA git checkout --):
 * 1. Sacar `const access = await validateSubjectAccess(...)`: el test de quién
 *    puede debe fallar (y aparecerían llamadas sin alcance).
 * 2. `isLocationEvidenceTableMissing(err)` → `false`: el test de 42P01 debe fallar.
 * 3. Responder `Response.json({ ...view, latitude: -34 })`: el test de sin
 *    coordenadas debe fallar.
 */
