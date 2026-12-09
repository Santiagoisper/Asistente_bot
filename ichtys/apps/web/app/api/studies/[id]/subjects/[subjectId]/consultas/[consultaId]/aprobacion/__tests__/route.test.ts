import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * POST .../consultas/[consultaId]/aprobacion (docs/decisions/consulta-guardado.md). La ruta decide quién
 * puede, limita el ritmo, valida el cuerpo y llama al servicio dentro de una transacción; el
 * servicio decide el resto. Cada rechazo se prueba por su causa exacta: que no se llegó al servicio.
 */
const mocks = vi.hoisted(() => {
  class MockAccessError extends Error {
    constructor(message: string, readonly status: 401 | 403 | 404) {
      super(message)
    }
  }
  class MockJsonBodyTooLargeError extends Error {}
  return {
    AccessError: MockAccessError,
    JsonBodyTooLargeError: MockJsonBodyTooLargeError,
    validateSubjectAccess: vi.fn(),
    service: vi.fn(),
    txConsultaStore: vi.fn(),
    rateLimit: vi.fn(),
    readJsonBody: vi.fn(),
    transactions: 0,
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
      return work({ marca: 'transaccion' })
    },
  },
}))
vi.mock('../../../../../../../../../../lib/security/clinical-rate-limit', () => ({ clinicalRateLimit: mocks.rateLimit }))
vi.mock('../../../../../../../../../../lib/api/body-limit', () => ({ readJsonBody: mocks.readJsonBody, JsonBodyTooLargeError: mocks.JsonBodyTooLargeError }))
vi.mock('../../../../../../../../../../lib/consulta/guardado', () => ({ aprobarGuardada: mocks.service }))
vi.mock('../../../../../../../../../../lib/consulta/guardado-store', () => ({ txConsultaStore: mocks.txConsultaStore }))
vi.mock('../../../../../../../../../../lib/subjects/phi-fields', () => ({ PhiConfigError: class PhiConfigError extends Error {} }))

import { POST } from '../route'

const STUDY = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '22222222-2222-4222-8222-222222222222'
const CONSULTA = '33333333-3333-4333-8333-333333333333'
const HASH = 'a'.repeat(64)
const params = { params: Promise.resolve({ id: STUDY, subjectId: SUBJECT, consultaId: CONSULTA }) }
const context = { orgId: 'org-1', userId: 'user_medica', study: { id: STUDY }, subject: { id: SUBJECT } }
const BODY = { revisionHash: HASH, confirmados: ['huella_debil'] }

const request = () => new Request('http://test/x', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.transactions = 0
  mocks.validateSubjectAccess.mockReset().mockResolvedValue(context)
  mocks.rateLimit.mockReset().mockResolvedValue(null)
  mocks.readJsonBody.mockReset().mockResolvedValue(BODY)
  mocks.txConsultaStore.mockReturnValue({ store: true })
  mocks.service.mockReset().mockResolvedValue({ status: 'approved', hash: HASH })
})

describe('quién puede y con qué límites', () => {
  it('pide la capacidad de escribir evolución y no llega al servicio si se la niegan', async () => {
    mocks.validateSubjectAccess.mockRejectedValue(new mocks.AccessError('no', 403))
    const res = await POST(request(), params)
    expect(res.status).toBe(403)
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
    const res = await POST(request(), params)
    expect(res.status).toBe(429)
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
    ['un campo de más (quien aprueba o la hora)', { ...BODY, investigador: 'otro', fecha: '2020-01-01' }],
    ['un hash que no es sha256', { ...BODY, revisionHash: 'zzz' }],
  ])('rechaza %s con 400, sin llegar al servicio', async (_n, body) => {
    mocks.readJsonBody.mockResolvedValue(body)
    expect((await POST(request(), params)).status).toBe(400)
    expect(mocks.service).not.toHaveBeenCalled()
  })
})

describe('lo que decide el servidor', () => {
  it('llama al servicio en una transacción, con el alcance y quien actúa tomados del acceso, no del cuerpo', async () => {
    const res = await POST(request(), params)
    expect(res.status).toBe(200)
    expect(mocks.transactions).toBe(1)
    expect(mocks.txConsultaStore).toHaveBeenCalledWith({ marca: 'transaccion' }, { orgId: 'org-1', studyId: STUDY, subjectId: SUBJECT })
    const [, call] = mocks.service.mock.calls[0]!
    expect(call).toMatchObject({ orgId: 'org-1', studyId: STUDY, subjectId: SUBJECT, consultaId: CONSULTA, actorId: 'user_medica' })
    expect(call.now).toBeInstanceOf(Date)
  })

  it.each([
    ['not_found', 404],
    ['not_creator', 403],
    ['stale', 409],
    ['already_approved', 409],
    ['corrupt', 500],
  ])('traduce %s a %i', async (status, http) => {
    mocks.service.mockResolvedValue({ status })
    expect((await POST(request(), params)).status).toBe(http)
  })

  it('un bloqueo es 422 con los códigos, sin texto clínico', async () => {
    mocks.service.mockResolvedValue({ status: 'blocked', codigos: ['tramo_incierto'] })
    const res = await POST(request(), params)
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'blocked', codigos: ['tramo_incierto'] })
  })

  it('pasa al servicio el hash visto y los avisos confirmados, nada más', async () => {
    await POST(request(), params)
    expect(mocks.service.mock.calls[0]![1]).toMatchObject({ revisionHash: HASH, confirmados: ['huella_debil'] })
  })
})
