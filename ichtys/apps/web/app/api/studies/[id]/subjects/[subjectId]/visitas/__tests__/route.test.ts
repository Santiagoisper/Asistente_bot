import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * GET/POST de .../visitas y POST de .../visitas/anular: quién puede, qué cuerpo vale y qué código HTTP
 * corresponde a cada causa de rechazo. El alcance sale del acceso, nunca del cuerpo del pedido.
 */
const mocks = vi.hoisted(() => {
  class MockAccessError extends Error {
    constructor(message: string, readonly status: 401 | 403 | 404) {
      super(message)
    }
  }
  class MockVisitError extends Error {
    constructor(readonly code: string) {
      super(code)
    }
  }
  return { AccessError: MockAccessError, VisitError: MockVisitError, validateSubjectAccess: vi.fn(), limit: vi.fn(), schedule: vi.fn(), list: vi.fn(), register: vi.fn(), voidVisit: vi.fn(), currentAttrs: vi.fn() }
})

vi.mock('@ichtys/auth', () => ({
  validateSubjectAccess: mocks.validateSubjectAccess,
  handleApiError: (err: unknown) => (err instanceof mocks.AccessError ? new Response('denied', { status: err.status }) : new Response('Internal Server Error', { status: 500 })),
}))
vi.mock('../../../../../../../../lib/security/clinical-rate-limit', () => ({ clinicalRateLimit: mocks.limit }))
vi.mock('../../../../../../../../lib/visitas/schedule', () => ({ loadVisitSchedule: mocks.schedule }))
vi.mock('../../../../../../../../lib/visitas/visit-store', () => ({ VisitError: mocks.VisitError, listSubjectVisits: mocks.list, registerVisit: mocks.register, voidVisit: mocks.voidVisit }))
vi.mock('../../../../../../../../lib/subjects/subject-attributes-service', () => ({ getCurrentAttributes: mocks.currentAttrs }))

import { GET, POST, isAcceptableVisitDay } from '../route'
import { POST as ANULAR } from '../anular/route'
// La clave del mapa de reglas usa la misma normalización que la ruta: no duplicar la convención.
import { normalizeVisitName } from '../../../../../../../../lib/visitas/visit-progress'

const STUDY = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '22222222-2222-4222-8222-222222222222'
const RECORD = '33333333-3333-4333-8333-333333333333'
const params = { params: Promise.resolve({ id: STUDY, subjectId: SUBJECT }) }
const context = { orgId: 'org-1', userId: 'user_medica', study: { id: STUDY }, subject: { id: SUBJECT } }
const SCOPE = { orgId: 'org-1', studyId: STUDY, subjectId: SUBJECT }
const hoy = new Date().toISOString().slice(0, 10)
const pedido = (body?: unknown) => new Request('http://test/x', { method: 'POST', body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) })
const sheet = [{ order: 1, name: 'V1', label: null, day: 0, window: '—', procedures: [], sourcePages: [], needsReview: false }]

beforeEach(() => {
  vi.clearAllMocks()
  mocks.validateSubjectAccess.mockReset().mockResolvedValue(context)
  mocks.limit.mockReset().mockResolvedValue(null)
  mocks.schedule.mockReset().mockResolvedValue({ sheet, approved: true, rulesByName: new Map() })
  mocks.list.mockReset().mockResolvedValue([])
  mocks.register.mockReset().mockResolvedValue({ id: 'nuevo' })
  mocks.voidVisit.mockReset().mockResolvedValue({ id: 'anulacion' })
  mocks.currentAttrs.mockReset().mockResolvedValue(null)
})

describe('quién puede', () => {
  it('registrar y anular piden la capacidad de redactar notas clínicas; leer pide solo la de ver', async () => {
    mocks.validateSubjectAccess.mockRejectedValue(new mocks.AccessError('no', 403))
    expect((await POST(pedido({ visitName: 'V1', occurredOn: hoy }), params)).status).toBe(403)
    expect(mocks.validateSubjectAccess).toHaveBeenLastCalledWith(SUBJECT, STUDY, { require: 'clinical.author' })
    expect((await ANULAR(pedido({ recordId: RECORD, reason: 'motivo largo' }), params)).status).toBe(403)
    expect(mocks.validateSubjectAccess).toHaveBeenLastCalledWith(SUBJECT, STUDY, { require: 'clinical.author' })
    expect((await GET(pedido(), params)).status).toBe(403)
    expect(mocks.validateSubjectAccess).toHaveBeenLastCalledWith(SUBJECT, STUDY)
    expect(mocks.register).not.toHaveBeenCalled()
    expect(mocks.voidVisit).not.toHaveBeenCalled()
  })
})

describe('tabla de visitas todavía sin aplicar', () => {
  const sinTabla = () => Object.assign(new Error('failed query'), { cause: Object.assign(new Error('no existe'), { code: '42P01' }) })
  it('GET, POST y anular responden 503 visits_not_ready en vez de 500', async () => {
    mocks.list.mockRejectedValueOnce(sinTabla())
    expect((await GET(pedido(), params)).status).toBe(503)
    mocks.register.mockRejectedValueOnce(sinTabla())
    const post = await POST(pedido({ visitName: 'V1', occurredOn: hoy }), params)
    expect(post.status).toBe(503)
    expect(await post.json()).toEqual({ error: 'visits_not_ready' })
    mocks.voidVisit.mockRejectedValueOnce(sinTabla())
    expect((await ANULAR(pedido({ recordId: RECORD, reason: 'motivo largo' }), params)).status).toBe(503)
  })
})

describe('GET', () => {
  it('devuelve el avance sobre el cronograma con el alcance tomado del acceso y sin caché', async () => {
    const res = await GET(pedido(), params)
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(mocks.list).toHaveBeenCalledWith(SCOPE)
    expect(mocks.currentAttrs).toHaveBeenCalledWith(SCOPE)
    const cuerpo = await res.json()
    expect(cuerpo.approved).toBe(true)
    expect(cuerpo.progress[0]).toMatchObject({ state: 'pending', suggested: true })
    // Sin reglas en el protocolo, el filtro viene null: la pantalla muestra la lista completa.
    expect(cuerpo.progress[0].filter).toBe(null)
  })

  it('con reglas y datos cargados, clasifica los procedimientos de cada visita para este paciente', async () => {
    mocks.schedule.mockResolvedValueOnce({
      sheet: [{ ...sheet[0], procedures: ['Ecografía', 'Mamografía'] }],
      approved: true,
      rulesByName: new Map([[normalizeVisitName('V1'), [{ procedure: 'Mamografía', rule: { sex: ['masculino'] } }]]]),
    })
    mocks.currentAttrs.mockResolvedValueOnce({ sex: 'femenino', birth: null, arm: null, recordedAt: null })
    const cuerpo = await (await GET(pedido(), params)).json()
    expect(cuerpo.progress[0].filter).toEqual({
      corresponds: ['Ecografía'],
      needsReview: [],
      notCorresponds: [{ procedure: 'Mamografía', reason: 'solo sexo masculino' }],
    })
  })

  it('sin los datos del paciente, lo que tiene regla va a revisar con lo que falta — nunca a «no corresponde»', async () => {
    mocks.schedule.mockResolvedValueOnce({
      sheet: [{ ...sheet[0], procedures: ['Mamografía'] }],
      approved: true,
      rulesByName: new Map([[normalizeVisitName('V1'), [{ procedure: 'Mamografía', rule: { sex: ['masculino'], minAgeYears: 18 } }]]]),
    })
    const cuerpo = await (await GET(pedido(), params)).json()
    expect(cuerpo.progress[0].filter).toEqual({
      corresponds: [],
      needsReview: [{ procedure: 'Mamografía', missing: ['sex', 'birth'], missingLabel: 'sexo/edad' }],
      notCorresponds: [],
    })
  })

  it('si los datos del paciente no se pueden leer, el avance no se rompe', async () => {
    mocks.schedule.mockResolvedValueOnce({
      sheet: [{ ...sheet[0], procedures: ['Mamografía'] }],
      approved: true,
      rulesByName: new Map([[normalizeVisitName('V1'), [{ procedure: 'Mamografía', rule: { sex: ['masculino'] } }]]]),
    })
    mocks.currentAttrs.mockRejectedValueOnce(new Error('sin tabla'))
    const res = await GET(pedido(), params)
    expect(res.status).toBe(200)
    const cuerpo = await res.json()
    expect(cuerpo.progress[0].filter.needsReview).toEqual([{ procedure: 'Mamografía', missing: ['sex'], missingLabel: 'sexo' }])
  })
})

describe('POST registrar', () => {
  it('registra con el alcance y el autor del acceso y responde 201', async () => {
    const res = await POST(pedido({ visitName: 'V1', occurredOn: hoy }), params)
    expect(res.status).toBe(201)
    expect(mocks.register).toHaveBeenCalledWith({ scope: SCOPE, userId: 'user_medica', schedule: [{ name: 'V1', order: 1 }], visitName: 'V1', occurredOn: hoy, agendaItemId: null })
  })

  it.each([
    ['sin cuerpo', undefined],
    ['JSON roto', '{no'],
    ['día mal formado', { visitName: 'V1', occurredOn: '10/12/2026' }],
    ['día inexistente', { visitName: 'V1', occurredOn: '2026-02-31' }],
    ['día muy en el futuro', { visitName: 'V1', occurredOn: '2999-01-01' }],
    ['visita vacía', { visitName: '  ', occurredOn: hoy }],
    ['turno que no es uuid', { visitName: 'V1', occurredOn: hoy, agendaItemId: 'x' }],
  ])('rechaza %s con 400 y no escribe', async (_n, cuerpo) => {
    const res = await POST(pedido(cuerpo), params)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_body' })
    expect(mocks.register).not.toHaveBeenCalled()
  })

  it('una visita ya hecha responde 409 already_done; fuera del cronograma, 422', async () => {
    mocks.register.mockRejectedValueOnce(new mocks.VisitError('already_done'))
    const repetida = await POST(pedido({ visitName: 'V1', occurredOn: hoy }), params)
    expect(repetida.status).toBe(409)
    expect(await repetida.json()).toEqual({ error: 'already_done' })
    mocks.register.mockRejectedValueOnce(new mocks.VisitError('visit_not_in_schedule'))
    expect((await POST(pedido({ visitName: 'V1', occurredOn: hoy }), params)).status).toBe(422)
  })

  it('si el límite de pedidos corta, devuelve esa respuesta y no escribe', async () => {
    mocks.limit.mockResolvedValue(new Response('slow', { status: 429 }))
    expect((await POST(pedido({ visitName: 'V1', occurredOn: hoy }), params)).status).toBe(429)
    expect(mocks.register).not.toHaveBeenCalled()
  })
})

describe('POST anular', () => {
  it('anula con el alcance del acceso y responde 201', async () => {
    const res = await ANULAR(pedido({ recordId: RECORD, reason: 'Se cargó en el paciente equivocado' }), params)
    expect(res.status).toBe(201)
    expect(mocks.voidVisit).toHaveBeenCalledWith({ scope: SCOPE, userId: 'user_medica', recordId: RECORD, reason: 'Se cargó en el paciente equivocado' })
  })

  it.each([
    ['motivo muy corto', { recordId: RECORD, reason: 'no' }],
    ['registro que no es uuid', { recordId: 'abc', reason: 'motivo largo' }],
    ['sin cuerpo', undefined],
  ])('rechaza %s con 400', async (_n, cuerpo) => {
    expect((await ANULAR(pedido(cuerpo), params)).status).toBe(400)
    expect(mocks.voidVisit).not.toHaveBeenCalled()
  })

  it('ya anulado responde 409; registro inexistente, 404', async () => {
    mocks.voidVisit.mockRejectedValueOnce(new mocks.VisitError('already_voided'))
    expect((await ANULAR(pedido({ recordId: RECORD, reason: 'motivo largo' }), params)).status).toBe(409)
    mocks.voidVisit.mockRejectedValueOnce(new mocks.VisitError('record_not_found'))
    expect((await ANULAR(pedido({ recordId: RECORD, reason: 'motivo largo' }), params)).status).toBe(404)
  })
})

describe('isAcceptableVisitDay', () => {
  const ahora = new Date('2026-12-14T12:00:00.000Z')
  it('acepta hoy, el pasado y un día de margen; rechaza más allá y fechas inexistentes', () => {
    expect(isAcceptableVisitDay('2026-12-14', ahora)).toBe(true)
    expect(isAcceptableVisitDay('2026-01-02', ahora)).toBe(true)
    expect(isAcceptableVisitDay('2026-12-15', ahora)).toBe(true)
    expect(isAcceptableVisitDay('2026-12-16', ahora)).toBe(false)
    expect(isAcceptableVisitDay('2026-02-30', ahora)).toBe(false)
  })
})
