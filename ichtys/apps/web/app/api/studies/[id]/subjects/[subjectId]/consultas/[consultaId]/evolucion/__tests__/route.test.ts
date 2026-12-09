import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * POST .../consultas/[consultaId]/evolucion (docs/decisions/consulta-marco-legal.md). La ruta decide quién
 * puede, limita el ritmo, valida el cuerpo, llama al servicio dentro de UNA transacción y, recién después
 * del commit, propone el perfil. Cada rechazo se prueba por su causa exacta: que no se llegó al servicio.
 */
const mocks = vi.hoisted(() => {
  class MockAccessError extends Error {
    constructor(message: string, readonly status: 401 | 403 | 404) {
      super(message)
    }
  }
  class MockJsonBodyTooLargeError extends Error {}
  class MockPhiConfigError extends Error {}
  return {
    AccessError: MockAccessError,
    JsonBodyTooLargeError: MockJsonBodyTooLargeError,
    PhiConfigError: MockPhiConfigError,
    validateSubjectAccess: vi.fn(),
    service: vi.fn(),
    txEvolucionStore: vi.fn(),
    rateLimit: vi.fn(),
    readJsonBody: vi.fn(),
    loadLabels: vi.fn(),
    propose: vi.fn(),
    transactions: 0,
    order: [] as string[],
  }
})

vi.mock('@ichtys/auth', () => ({
  validateSubjectAccess: mocks.validateSubjectAccess,
  handleApiError: (err: unknown) =>
    err instanceof mocks.AccessError ? new Response('denied', { status: err.status }) : new Response('Internal Server Error', { status: 500 }),
}))
vi.mock('@ichtys/db', () => ({
  db: {
    transaction: async <T,>(work: (tx: unknown) => Promise<T>) => {
      mocks.transactions += 1
      mocks.order.push('tx-start')
      const out = await work({ marca: 'transaccion' })
      mocks.order.push('tx-commit')
      return out
    },
  },
}))
vi.mock('../../../../../../../../../../lib/security/clinical-rate-limit', () => ({ clinicalRateLimit: mocks.rateLimit }))
vi.mock('../../../../../../../../../../lib/api/body-limit', () => ({ readJsonBody: mocks.readJsonBody, JsonBodyTooLargeError: mocks.JsonBodyTooLargeError }))
vi.mock('../../../../../../../../../../lib/consulta/evolucion', () => ({ crearEvolucionDeConsulta: mocks.service }))
vi.mock('../../../../../../../../../../lib/consulta/evolucion-store', () => ({ txEvolucionStore: mocks.txEvolucionStore }))
vi.mock('../../../../../../../../../../lib/subjects/study-visit-names', () => ({ loadStudyVisitLabels: mocks.loadLabels }))
vi.mock('../../../../../../../../../../lib/subjects/patient-profile-service', () => ({ proposeProfileFromEvolution: mocks.propose }))
vi.mock('../../../../../../../../../../lib/subjects/phi-fields', () => ({ PhiConfigError: mocks.PhiConfigError }))
vi.mock('../../../../../../../../../../lib/observability/logger', () => ({ getOrCreateRequestId: () => 'req-1' }))

import { POST } from '../route'

const STUDY = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '22222222-2222-4222-8222-222222222222'
const CONSULTA = '33333333-3333-4333-8333-333333333333'
const params = { params: Promise.resolve({ id: STUDY, subjectId: SUBJECT, consultaId: CONSULTA }) }
const context = { orgId: 'org-1', userId: 'user_medica', study: { id: STUDY }, subject: { id: SUBJECT } }
const request = () => new Request('http://test/x', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.transactions = 0
  mocks.order = []
  mocks.validateSubjectAccess.mockReset().mockResolvedValue(context)
  mocks.rateLimit.mockReset().mockResolvedValue(null)
  mocks.readJsonBody.mockReset().mockResolvedValue({ visitLabel: ' Visita 1 ' })
  mocks.loadLabels.mockReset().mockResolvedValue(['Visita 1'])
  mocks.txEvolucionStore.mockReturnValue({ store: true })
  mocks.service.mockReset().mockResolvedValue({ status: 'created', evolutionId: 'e1', content: 'texto', piiWarnings: [] })
  mocks.propose.mockReset().mockImplementation(async () => {
    mocks.order.push('propose')
    return { factCount: 2 }
  })
})

describe('quién puede y con qué límites', () => {
  it('pide la capacidad de escribir evolución y no llega al servicio si se la niegan', async () => {
    mocks.validateSubjectAccess.mockRejectedValue(new mocks.AccessError('no', 403))
    expect((await POST(request(), params)).status).toBe(403)
    expect(mocks.validateSubjectAccess).toHaveBeenCalledWith(SUBJECT, STUDY, { require: 'clinical.author' })
    expect(mocks.service).not.toHaveBeenCalled()
    expect(mocks.transactions).toBe(0)
  })

  it('un id de consulta que no es un uuid es 404, sin llegar al servicio', async () => {
    const res = await POST(request(), { params: Promise.resolve({ id: STUDY, subjectId: SUBJECT, consultaId: 'no-es-uuid' }) })
    expect(res.status).toBe(404)
    expect(mocks.service).not.toHaveBeenCalled()
  })

  it('devuelve lo que decidió el limitador de ritmo y no llega al servicio', async () => {
    mocks.rateLimit.mockResolvedValue(new Response('slow down', { status: 429 }))
    expect((await POST(request(), params)).status).toBe(429)
    expect(mocks.rateLimit.mock.calls[0]![0]).toBe('evolution_write')
    expect(mocks.service).not.toHaveBeenCalled()
  })
})

describe('el cuerpo', () => {
  it('un cuerpo demasiado grande es 413', async () => {
    mocks.readJsonBody.mockRejectedValue(new mocks.JsonBodyTooLargeError())
    expect((await POST(request(), params)).status).toBe(413)
    expect(mocks.service).not.toHaveBeenCalled()
  })

  it('un cuerpo que no es JSON es 400', async () => {
    mocks.readJsonBody.mockRejectedValue(new Error('json'))
    expect((await POST(request(), params)).status).toBe(400)
    expect(mocks.service).not.toHaveBeenCalled()
  })

  it.each([
    ['el texto de la evolución (sale de la revisión aprobada, no del cuerpo)', { content: 'inventado' }],
    ['quien actúa', { authorUserId: 'otro' }],
    ['un rótulo demasiado largo', { visitLabel: 'x'.repeat(101) }],
  ])('rechaza %s con 400, sin llegar al servicio', async (_n, body) => {
    mocks.readJsonBody.mockResolvedValue(body)
    expect((await POST(request(), params)).status).toBe(400)
    expect(mocks.service).not.toHaveBeenCalled()
  })
})

describe('lo que decide el servidor', () => {
  it('llama al servicio en una transacción, con alcance y actor tomados del acceso, y el rótulo recortado', async () => {
    const res = await POST(request(), params)
    expect(res.status).toBe(201)
    expect(mocks.transactions).toBe(1)
    expect(mocks.txEvolucionStore).toHaveBeenCalledWith({ marca: 'transaccion' }, { orgId: 'org-1', studyId: STUDY, subjectId: SUBJECT })
    expect(mocks.service).toHaveBeenCalledWith(
      { store: true },
      { orgId: 'org-1', studyId: STUDY, subjectId: SUBJECT, actorId: 'user_medica', consultaId: CONSULTA, visitLabel: 'Visita 1', protocolVisitLabels: ['Visita 1'] },
    )
  })

  it('sin rótulo manda null, no una cadena vacía', async () => {
    mocks.readJsonBody.mockResolvedValue({ visitLabel: '   ' })
    await POST(request(), params)
    expect(mocks.service.mock.calls[0]![1]).toMatchObject({ visitLabel: null })
  })

  it('propone el perfil DESPUÉS de confirmar la transacción, nunca dentro', async () => {
    const res = await POST(request(), params)
    expect(mocks.order).toEqual(['tx-start', 'tx-commit', 'propose'])
    expect(await res.json()).toEqual({ status: 'created', evolutionId: 'e1', piiWarnings: [], profileProposal: 'pending' })
  })

  it('si falla la propuesta de perfil la evolución igual queda creada y se avisa', async () => {
    mocks.propose.mockRejectedValue(new Error('modelo caído'))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const res = await POST(request(), params)
    expect(res.status).toBe(201)
    expect((await res.json()).profileProposal).toBe('failed')
  })

  it.each([
    ['not_found', 404],
    ['not_approver', 403],
    ['not_approved', 409],
    ['already_created', 409],
    ['invalid_visit_label', 400],
    ['corrupt', 500],
  ])('el estado %s del servicio es HTTP %i y no propone perfil', async (status, http) => {
    mocks.service.mockResolvedValue({ status })
    expect((await POST(request(), params)).status).toBe(http)
    expect(mocks.propose).not.toHaveBeenCalled()
  })

  it('sin la clave de cifrado devuelve 503', async () => {
    mocks.service.mockRejectedValue(new mocks.PhiConfigError())
    expect((await POST(request(), params)).status).toBe(503)
  })
})
