import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * GET/POST de .../attributes: quién puede cargar (D-P1), qué cuerpo vale y qué código HTTP corresponde a cada
 * causa de rechazo. El alcance sale del acceso, nunca del cuerpo. La auditoría no lleva el valor.
 */
const mocks = vi.hoisted(() => {
  class MockAccessError extends Error {
    constructor(message: string, readonly status: 401 | 403 | 404) {
      super(message)
    }
  }
  class MockAttributeError extends Error {
    constructor(readonly code: string) {
      super(code)
    }
  }
  return {
    AccessError: MockAccessError,
    AttributeServiceError: MockAttributeError,
    validateSubjectAccess: vi.fn(),
    limit: vi.fn(),
    delegations: vi.fn(),
    current: vi.fn(),
    record: vi.fn(),
    canManage: vi.fn(),
    audited: vi.fn(),
    latestSpec: vi.fn(),
  }
})

vi.mock('@ichtys/auth', () => ({
  validateSubjectAccess: mocks.validateSubjectAccess,
  handleApiError: (err: unknown) => (err instanceof mocks.AccessError ? new Response('denied', { status: err.status }) : new Response('Internal Server Error', { status: 500 })),
}))
// El schema real, desde la hoja del paquete: así los specs de prueba pasan el mismo
// validador que en producción (y sin arrastrar el barrel completo al test).
vi.mock('@ichtys/ingestion', async () => {
  const { studySpecSchema } = await import('@ichtys/ingestion/study-spec')
  return { getLatestStudySpec: mocks.latestSpec, studySpecSchema }
})
vi.mock('../../../../../../../../lib/security/clinical-rate-limit', () => ({ clinicalRateLimit: mocks.limit }))
vi.mock('../../../../../../../../lib/access/delegation-service', () => ({ listDelegations: mocks.delegations }))
vi.mock('../../../../../../../../lib/access/permissions', () => ({ canManageOrgAccess: mocks.canManage }))
vi.mock('../../../../../../../../lib/os/org-settings', () => ({ loadOrgTimeZone: async () => 'America/Argentina/Buenos_Aires' }))
vi.mock('../../../../../../../../lib/audit/audited-write', () => ({
  auditedWrite: async (write: (tx: unknown) => Promise<unknown>, audit: (outcome: never) => unknown) => {
    const outcome = await write({})
    mocks.audited(audit(outcome as never))
    return outcome
  },
}))
vi.mock('../../../../../../../../lib/subjects/subject-attributes-service', () => ({
  AttributeServiceError: mocks.AttributeServiceError,
  getCurrentAttributes: mocks.current,
  recordAttributes: mocks.record,
}))

import { GET, POST } from '../route'

const STUDY = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '22222222-2222-4222-8222-222222222222'
const params = { params: Promise.resolve({ id: STUDY, subjectId: SUBJECT }) }
const context = { orgId: 'org-1', userId: 'user_medica', study: { id: STUDY }, subject: { id: SUBJECT }, access: {} }
const SCOPE = { orgId: 'org-1', studyId: STUDY, subjectId: SUBJECT }
const pedido = (body?: unknown) => new Request('http://test/x', { method: 'POST', body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) })
const vigente = { userId: 'user_medica', tasks: ['visitas'], validFrom: '2000-01-01', validUntil: null }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.validateSubjectAccess.mockReset().mockResolvedValue(context)
  mocks.limit.mockReset().mockResolvedValue(null)
  mocks.delegations.mockReset().mockResolvedValue([vigente])
  mocks.canManage.mockReset().mockReturnValue(false)
  mocks.current.mockReset().mockResolvedValue(null)
  mocks.record.mockReset().mockResolvedValue({ id: 'nuevo', changed: ['sex'] })
  mocks.latestSpec.mockReset().mockResolvedValue(null)
})

describe('quién puede', () => {
  it('cargar pide la capacidad de redactar notas; leer pide solo la de ver', async () => {
    mocks.validateSubjectAccess.mockRejectedValue(new mocks.AccessError('no', 403))
    expect((await POST(pedido({ sex: 'femenino' }), params)).status).toBe(403)
    expect(mocks.validateSubjectAccess).toHaveBeenLastCalledWith(SUBJECT, STUDY, { require: 'clinical.author' })
    expect((await GET(pedido(), params)).status).toBe(403)
    expect(mocks.validateSubjectAccess).toHaveBeenLastCalledWith(SUBJECT, STUDY)
    expect(mocks.record).not.toHaveBeenCalled()
  })

  it('con delegaciones cargadas, carga quien tiene una vigente de visitas', async () => {
    expect((await POST(pedido({ sex: 'femenino' }), params)).status).toBe(201)
    mocks.delegations.mockResolvedValue([{ ...vigente, tasks: ['consentimiento'] }])
    const res = await POST(pedido({ sex: 'femenino' }), params)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'not_allowed' })
  })

  it('con delegaciones vencidas no carga', async () => {
    mocks.delegations.mockResolvedValue([{ ...vigente, validUntil: '2001-01-01' }])
    expect((await POST(pedido({ sex: 'femenino' }), params)).status).toBe(403)
  })

  it('sin delegaciones en el estudio, carga solo la administración de accesos', async () => {
    mocks.delegations.mockResolvedValue([])
    expect((await POST(pedido({ sex: 'femenino' }), params)).status).toBe(403)
    mocks.canManage.mockReturnValue(true)
    expect((await POST(pedido({ sex: 'femenino' }), params)).status).toBe(201)
  })

  it('GET avisa si quien mira puede cargar', async () => {
    const res = await GET(pedido(), params)
    expect(await res.json()).toEqual({ attributes: null, canEdit: true, armOptions: [] })
    mocks.delegations.mockResolvedValue([])
    expect((await (await GET(pedido(), params)).json()).canEdit).toBe(false)
  })
})

describe('qué cuerpo vale', () => {
  it.each([
    ['vacío', {}],
    ['sexo fuera de la lista', { sex: 'mujer' }],
    ['mes inexistente', { birth: '1970-13' }],
    ['mes antes de 1900', { birth: '1899-12' }],
    ['mes futuro', { birth: '2999-01' }],
    ['formato con día', { birth: '1970-03-05' }],
    ['campo de más', { sex: 'femenino', peso: 70 }],
    ['rama vacía', { arm: '' }],
    ['no es JSON', 'no-json'],
  ])('rechaza %s con 400', async (_nombre, cuerpo) => {
    expect((await POST(pedido(cuerpo), params)).status).toBe(400)
    expect(mocks.record).not.toHaveBeenCalled()
  })

  it('guarda con el alcance del acceso y no registra el valor en la auditoría', async () => {
    mocks.record.mockResolvedValue({ id: 'nuevo', changed: ['sex', 'birth'] })
    const res = await POST(pedido({ sex: 'femenino', birth: '1970-03' }), params)
    expect(res.status).toBe(201)
    expect(mocks.record).toHaveBeenCalledWith({}, { scope: SCOPE, actorId: 'user_medica', input: { sex: 'femenino', birth: '1970-03' } })
    const entry = mocks.audited.mock.calls[0]![0]
    expect(entry).toMatchObject({ action: 'subject_attributes.recorded', orgId: 'org-1', studyId: STUDY, resourceType: 'subject_attributes', metadata: { subjectId: SUBJECT, fields: ['sex', 'birth'] } })
    expect(JSON.stringify(entry)).not.toMatch(/femenino|1970/)
  })
})

describe('rama del participante (D-P3)', () => {
  const visita = {
    name: 'Visita 1',
    label: null,
    day: 1,
    windowDays: null,
    windowBefore: null,
    windowAfter: null,
    procedures: ['Analítica'],
    sourcePages: [12],
    confidence: 'high',
  }
  const specConRamas = {
    identification: { protocolCode: null, title: null, phase: null, sourcePages: [] },
    inclusionCriteria: [],
    exclusionCriteria: [],
    endpoints: [],
    visits: [visita],
    arms: ['Experimental', 'Control'],
  }

  it('GET ofrece las ramas declaradas en el protocolo aprobado', async () => {
    mocks.latestSpec.mockResolvedValueOnce({ spec: specConRamas })
    const cuerpo = await (await GET(pedido(), params)).json()
    expect(cuerpo.armOptions).toEqual(['Experimental', 'Control'])
  })

  it('GET sin protocolo aprobado no ofrece ramas', async () => {
    const cuerpo = await (await GET(pedido(), params)).json()
    expect(cuerpo.armOptions).toEqual([])
  })

  it('POST guarda una rama declarada en el protocolo y audita el campo, no el valor', async () => {
    mocks.latestSpec.mockResolvedValue({ spec: specConRamas })
    mocks.record.mockResolvedValueOnce({ id: 'nuevo', changed: ['sex', 'arm'] })
    const res = await POST(pedido({ sex: 'femenino', arm: 'Experimental' }), params)
    expect(res.status).toBe(201)
    expect(mocks.record).toHaveBeenCalledWith({}, { scope: SCOPE, actorId: 'user_medica', input: { sex: 'femenino', arm: 'Experimental' } })
    const entry = mocks.audited.mock.calls[0]![0]
    expect(entry.metadata).toMatchObject({ subjectId: SUBJECT, fields: ['sex', 'arm'] })
    expect(JSON.stringify(entry)).not.toMatch(/Experimental/)
  })

  it.each([
    ['sin protocolo aprobado', null, 'arms_not_available'],
    ['rama que no está en el protocolo', { spec: specConRamas }, 'arm_not_declared'],
  ])('POST con rama y %s responde 400 con la causa y no escribe', async (_n, spec, error) => {
    mocks.latestSpec.mockResolvedValueOnce(spec)
    const res = await POST(pedido({ arm: spec ? 'Placebo' : 'Experimental' }), params)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error })
    expect(mocks.record).not.toHaveBeenCalled()
  })

  it('POST con arm null borra una rama mal cargada', async () => {
    const res = await POST(pedido({ sex: 'femenino', arm: null }), params)
    expect(res.status).toBe(201)
    expect(mocks.record).toHaveBeenCalledWith({}, { scope: SCOPE, actorId: 'user_medica', input: { sex: 'femenino', arm: null } })
  })
})

describe('errores del servicio', () => {
  it('«ya estaba así» responde 409 y «sujeto inexistente» 404', async () => {
    mocks.record.mockRejectedValueOnce(new mocks.AttributeServiceError('no_change'))
    expect((await POST(pedido({ sex: 'femenino' }), params)).status).toBe(409)
    mocks.record.mockRejectedValueOnce(new mocks.AttributeServiceError('subject_not_found'))
    expect((await POST(pedido({ sex: 'femenino' }), params)).status).toBe(404)
  })

  it('con la tabla todavía sin aplicar responde 503 attributes_not_ready', async () => {
    const sinTabla = Object.assign(new Error('failed query'), { cause: Object.assign(new Error('no existe'), { code: '42P01' }) })
    mocks.current.mockRejectedValueOnce(sinTabla)
    const res = await GET(pedido(), params)
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'attributes_not_ready' })
  })
})
