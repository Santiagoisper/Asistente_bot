import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * GET (listado) y POST (consulta simulada) de .../consultas: la ruta decide quién puede y qué
 * participante; el cuerpo del pedido no manda nada. Cada rechazo se prueba por su causa exacta.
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
    listar: vi.fn(),
    crear: vi.fn(),
    armar: vi.fn(),
    txConsultaStore: vi.fn(),
    limit: vi.fn(),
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
vi.mock('../../../../../../../../lib/consulta/guardado', () => ({ crearConsulta: mocks.crear }))
vi.mock('../../../../../../../../lib/consulta/guardado-store', () => ({ listarConsultas: mocks.listar, txConsultaStore: mocks.txConsultaStore }))
vi.mock('../../../../../../../../lib/consulta/simulada', () => ({ armarConsultaSimulada: mocks.armar }))
vi.mock('../../../../../../../../lib/security/clinical-rate-limit', () => ({ clinicalRateLimit: mocks.limit }))
vi.mock('../../../../../../../../lib/subjects/phi-fields', () => ({ PhiConfigError: class PhiConfigError extends Error {} }))

import { GET, POST } from '../route'

const STUDY = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '22222222-2222-4222-8222-222222222222'
const params = { params: Promise.resolve({ id: STUDY, subjectId: SUBJECT }) }
const context = { orgId: 'org-1', userId: 'user_medica', study: { id: STUDY }, subject: { id: SUBJECT } }
const SCOPE = { orgId: 'org-1', studyId: STUDY, subjectId: SUBJECT }
const RESULTADO = { tramos: [], avisos: [], revision: { numero: 1 } }
const pedido = (method: string, body?: string) => new Request('http://test/x', { method, body })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.transactions = 0
  mocks.validateSubjectAccess.mockReset().mockResolvedValue(context)
  mocks.txConsultaStore.mockReturnValue({ store: true })
  mocks.listar.mockReset().mockResolvedValue([{ id: 'c1', createdAt: '2026-12-09T00:00:00.000Z', esAutor: true, aprobada: false }])
  mocks.armar.mockReset().mockResolvedValue(RESULTADO)
  mocks.crear.mockReset().mockResolvedValue({ consultaId: 'nueva' })
  mocks.limit.mockReset().mockResolvedValue(null)
})

describe('quién puede', () => {
  it.each([
    ['GET', () => GET(pedido('GET'), params)],
    ['POST', () => POST(pedido('POST'), params)],
  ])('%s pide la capacidad de escribir evolución y no hace nada si se la niegan', async (_n, llamar) => {
    mocks.validateSubjectAccess.mockRejectedValue(new mocks.AccessError('no', 403))
    expect((await llamar()).status).toBe(403)
    expect(mocks.validateSubjectAccess).toHaveBeenCalledWith(SUBJECT, STUDY, { require: 'clinical.author' })
    expect(mocks.transactions).toBe(0)
    expect(mocks.listar).not.toHaveBeenCalled()
    expect(mocks.crear).not.toHaveBeenCalled()
  })
})

describe('GET: listado', () => {
  it('lista con el alcance y quien mira tomados del acceso, y no deja la respuesta en caché', async () => {
    const res = await GET(pedido('GET'), params)
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(mocks.listar).toHaveBeenCalledWith({ marca: 'transaccion' }, SCOPE, 'user_medica')
    expect(await res.json()).toEqual({ consultas: [{ id: 'c1', createdAt: '2026-12-09T00:00:00.000Z', esAutor: true, aprobada: false }] })
  })
})

describe('POST: consulta simulada', () => {
  it('crea con el alcance y el autor tomados del acceso y devuelve 201 con el id', async () => {
    const res = await POST(pedido('POST'), params)
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ status: 'created', consultaId: 'nueva' })
    expect(mocks.armar).toHaveBeenCalledWith(expect.any(Date), 'user_medica')
    const [store, args] = mocks.crear.mock.calls[0]!
    expect(store).toEqual({ store: true })
    expect(args).toMatchObject({ ...SCOPE, actorId: 'user_medica', resultado: RESULTADO })
    expect(mocks.txConsultaStore).toHaveBeenCalledWith({ marca: 'transaccion' }, SCOPE)
  })

  it('no lee el cuerpo: lo que mande quien llama no cambia nada', async () => {
    await POST(pedido('POST', JSON.stringify({ subjectId: 'otro', createdBy: 'otro', tramos: ['x'] })), params)
    expect(mocks.armar).toHaveBeenCalledWith(expect.any(Date), 'user_medica')
    expect(mocks.crear.mock.calls[0]![1]).toMatchObject(SCOPE)
  })

  it('si el límite de pedidos responde, devuelve esa respuesta y no crea nada', async () => {
    mocks.limit.mockResolvedValue(new Response('slow down', { status: 429 }))
    expect((await POST(pedido('POST'), params)).status).toBe(429)
    expect(mocks.crear).not.toHaveBeenCalled()
    expect(mocks.transactions).toBe(0)
  })

  it('sin cifrado configurado responde 503', async () => {
    const { PhiConfigError } = await import('../../../../../../../../lib/subjects/phi-fields')
    mocks.crear.mockRejectedValue(new PhiConfigError('sin clave'))
    const res = await POST(pedido('POST'), params)
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'phi_encryption_not_configured' })
  })
})
