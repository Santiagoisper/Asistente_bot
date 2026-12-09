import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * GET .../consultas/[consultaId]: la ruta decide quién puede y traduce lo que devuelve el servicio.
 * Cada rechazo se prueba por su causa exacta: que no se llegó al servicio.
 */
const mocks = vi.hoisted(() => {
  class MockAccessError extends Error {
    constructor(message: string, readonly status: 401 | 403 | 404) {
      super(message)
    }
  }
  return { AccessError: MockAccessError, validateSubjectAccess: vi.fn(), service: vi.fn(), txConsultaStore: vi.fn(), transactions: 0 }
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
vi.mock('../../../../../../../../../lib/consulta/lectura', () => ({ leerConsulta: mocks.service }))
vi.mock('../../../../../../../../../lib/consulta/guardado-store', () => ({ txConsultaStore: mocks.txConsultaStore }))
vi.mock('../../../../../../../../../lib/subjects/phi-fields', () => ({ PhiConfigError: class PhiConfigError extends Error {} }))

import { GET } from '../route'

const STUDY = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '22222222-2222-4222-8222-222222222222'
const CONSULTA = '33333333-3333-4333-8333-333333333333'
const params = { params: Promise.resolve({ id: STUDY, subjectId: SUBJECT, consultaId: CONSULTA }) }
const context = { orgId: 'org-1', userId: 'user_medica', study: { id: STUDY }, subject: { id: SUBJECT } }
const OK = { status: 'ok', vista: { tramos: [], frases: [], avisos: [], resumen: { medico: 0, paciente: 0, incierto: 0 } }, baseHash: 'a'.repeat(64), numero: 1, aprobada: false, esAutor: true }
const get = () => new Request('http://test/x')

beforeEach(() => {
  vi.clearAllMocks()
  mocks.transactions = 0
  mocks.validateSubjectAccess.mockReset().mockResolvedValue(context)
  mocks.txConsultaStore.mockReturnValue({ store: true })
  mocks.service.mockReset().mockResolvedValue(OK)
})

describe('quién puede', () => {
  it('pide la capacidad de escribir evolución y no llega al servicio si se la niegan', async () => {
    mocks.validateSubjectAccess.mockRejectedValue(new mocks.AccessError('no', 403))
    expect((await GET(get(), params)).status).toBe(403)
    expect(mocks.validateSubjectAccess).toHaveBeenCalledWith(SUBJECT, STUDY, { require: 'clinical.author' })
    expect(mocks.service).not.toHaveBeenCalled()
    expect(mocks.transactions).toBe(0)
  })

  it('un id de consulta que no es un uuid es 404, sin llegar al servicio', async () => {
    const res = await GET(get(), { params: Promise.resolve({ id: STUDY, subjectId: SUBJECT, consultaId: 'no-es-uuid' }) })
    expect(res.status).toBe(404)
    expect(mocks.service).not.toHaveBeenCalled()
  })
})

describe('lo que decide el servidor', () => {
  it('llama al servicio con el alcance y quien mira tomados del acceso, y no deja la respuesta en caché', async () => {
    const res = await GET(get(), params)
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(mocks.service).toHaveBeenCalledWith({ store: true }, { orgId: 'org-1', studyId: STUDY, subjectId: SUBJECT, consultaId: CONSULTA, actorId: 'user_medica' })
    expect(mocks.transactions).toBe(1)
  })

  it('devuelve la vista sin el campo status del servicio', async () => {
    const body = (await (await GET(get(), params)).json()) as Record<string, unknown>
    expect(body).not.toHaveProperty('status')
    expect(body).toMatchObject({ baseHash: 'a'.repeat(64), numero: 1, esAutor: true })
  })

  it.each([
    ['not_found', 404],
    ['corrupt', 500],
  ])('traduce %s a %i', async (status, http) => {
    mocks.service.mockResolvedValue({ status })
    expect((await GET(get(), params)).status).toBe(http)
  })
})
