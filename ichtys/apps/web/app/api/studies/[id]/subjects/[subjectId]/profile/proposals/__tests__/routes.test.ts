import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  class MockAccessError extends Error {
    constructor(message: string, readonly status: 401 | 403 | 404) {
      super(message)
    }
  }
  class MockProposalError extends Error {
    constructor(readonly code: string) {
      super(code)
    }
  }
  class MockUnreadableError extends Error {}
  class MockInvalidError extends Error {}
  return { AccessError: MockAccessError, ProfileProposalError: MockProposalError, ProfileUnreadableError: MockUnreadableError, ProfileInvalidError: MockInvalidError, validateSubjectAccess: vi.fn(), confirmProfileProposal: vi.fn(), rejectProfileProposal: vi.fn(), findSubjectEvolution: vi.fn() }
})

vi.mock('@ichtys/auth', () => ({
  validateSubjectAccess: mocks.validateSubjectAccess,
  handleApiError: (err: unknown) => (err instanceof mocks.AccessError ? new Response('x', { status: err.status }) : new Response('Internal Server Error', { status: 500 })),
}))
vi.mock('../../../../../../../../../lib/subjects/patient-profile-service', () => ({
  ProfileProposalError: mocks.ProfileProposalError,
  ProfileUnreadableError: mocks.ProfileUnreadableError,
  ProfileInvalidError: mocks.ProfileInvalidError,
  confirmProfileProposal: mocks.confirmProfileProposal,
  rejectProfileProposal: mocks.rejectProfileProposal,
}))
vi.mock('../../../../../../../../../lib/subjects/phi-fields', () => ({ PhiConfigError: class extends Error {} }))
vi.mock('../../../../../../../../../lib/subjects/evolution-reader', () => ({ findSubjectEvolution: mocks.findSubjectEvolution }))

import { POST as confirm } from '../[evolutionId]/confirm/route'
import { POST as reject } from '../[evolutionId]/reject/route'

const STUDY = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '22222222-2222-4222-8222-222222222222'
const EVO = '33333333-3333-4333-8333-333333333333'
const ctx = (evolutionId = EVO) => ({ params: Promise.resolve({ id: STUDY, subjectId: SUBJECT, evolutionId }) })
const req = () => new Request('https://os.example.test/x', { method: 'POST' })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.validateSubjectAccess.mockResolvedValue({ orgId: 'org-1', userId: 'user_md', study: { id: STUDY }, subject: { id: SUBJECT, subjectCode: 'E2E-001' } })
  mocks.findSubjectEvolution.mockResolvedValue({ id: EVO, authorUserId: 'user_md', voided: null })
  mocks.confirmProfileProposal.mockResolvedValue({ version: 1, labs: [] })
  mocks.rejectProfileProposal.mockResolvedValue({ version: 1, labs: [] })
})

describe('propuestas para el perfil — aceptar y descartar', () => {
  it.each([
    ['aceptar', confirm, mocks.confirmProfileProposal],
    ['descartar', reject, mocks.rejectProfileProposal],
  ] as const)('%s: exige poder escribir evoluciones y actúa a nombre de quien lo hace', async (_name, handler, service) => {
    const res = await handler(req(), ctx())
    expect(res.status).toBe(200)
    expect(mocks.validateSubjectAccess).toHaveBeenCalledWith(SUBJECT, STUDY, { require: 'clinical.author' })
    expect(service).toHaveBeenCalledWith({ orgId: 'org-1', studyId: STUDY, subjectId: SUBJECT, evolutionId: EVO, userId: 'user_md' })
    expect(await res.json()).toMatchObject({ subjectCode: 'E2E-001' })
  })

  it('sin acceso no se toca nada, y el rechazo es el del validador', async () => {
    mocks.validateSubjectAccess.mockRejectedValue(new mocks.AccessError('Not Found', 404))
    expect((await confirm(req(), ctx())).status).toBe(404)
    expect((await reject(req(), ctx())).status).toBe(404)
    expect(mocks.confirmProfileProposal).not.toHaveBeenCalled()
    expect(mocks.rejectProfileProposal).not.toHaveBeenCalled()
  })

  it('sin propuesta pendiente, o con un identificador que no lo es: 409 con código estable', async () => {
    mocks.confirmProfileProposal.mockRejectedValue(new mocks.ProfileProposalError('no_pending_proposal'))
    const missing = await confirm(req(), ctx())
    expect(missing.status).toBe(409)
    expect(await missing.json()).toEqual({ error: 'no_pending_proposal' })

    const malformed = await reject(req(), ctx('no-es-un-id'))
    expect(malformed.status).toBe(409)
    expect(mocks.rejectProfileProposal).not.toHaveBeenCalled()
  })

  it('un perfil guardado que no se pudo leer: 422 con código propio, no el 409 de «ya resuelta»', async () => {
    mocks.confirmProfileProposal.mockRejectedValueOnce(new mocks.ProfileUnreadableError())
    mocks.rejectProfileProposal.mockRejectedValueOnce(new mocks.ProfileUnreadableError())
    for (const handler of [confirm, reject]) {
      const res = await handler(req(), ctx())
      expect(res.status).toBe(422)
      expect(await res.json()).toEqual({ error: 'profile_unreadable' })
    }
  })

  it('un cambio que dejaba el perfil inválido: 422 con su código', async () => {
    mocks.confirmProfileProposal.mockRejectedValueOnce(new mocks.ProfileInvalidError())
    const res = await confirm(req(), ctx())
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'profile_invalid' })
  })
})

/** D24: lo retirado del perfil por venir de una evolución anulada son datos de otra persona. */
describe('propuestas para el perfil — la respuesta no lleva lo retirado', () => {
  const withRetired = {
    version: 1,
    labs: [],
    medications: [],
    conditions: [],
    retiredFacts: [{ evolutionId: EVO, retiredAt: '2026-11-14T20:00:00.000Z', retiredBy: 'user_x', labs: [{ name: 'Ferritina', value: 480 }], medications: [], conditions: ['Hipotiroidismo'] }],
  }

  it.each([
    ['aceptar', confirm, mocks.confirmProfileProposal],
    ['descartar', reject, mocks.rejectProfileProposal],
  ] as const)('%s: viaja por qué evolución se revisó, no qué se sacó ni quién', async (_name, handler, service) => {
    service.mockResolvedValue(withRetired)
    const text = await (await handler(req(), ctx())).text()
    for (const leaked of ['retiredFacts', 'Ferritina', 'Hipotiroidismo', 'user_x']) expect(text).not.toContain(leaked)
    expect(JSON.parse(text).profile.retiredFrom).toEqual([{ evolutionId: EVO, retiredAt: '2026-11-14T20:00:00.000Z' }])
  })
})

/**
 * D24: la propuesta se escribe unos segundos después de guardar la evolución (espera al modelo).
 * Si en ese rato alguien la anuló, la propuesta aparece tarde, sobre una evolución anulada.
 * No puede entrar al perfil del sujeto equivocado; descartarla sí se puede.
 */
describe('propuestas para el perfil — la evolución se anuló', () => {
  beforeEach(() => {
    mocks.findSubjectEvolution.mockResolvedValue({ id: EVO, authorUserId: 'user_md', voided: { reason: 'wrong_subject', declaredBy: 'user_x', declaredAt: new Date() } })
  })

  it('aceptar: 409 con código propio, y el perfil no se toca', async () => {
    const res = await confirm(req(), ctx())
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'evolution_voided' })
    expect(mocks.findSubjectEvolution).toHaveBeenCalledWith({ orgId: 'org-1', studyId: STUDY, subjectId: SUBJECT, evolutionId: EVO }, 'with-voided')
    expect(mocks.confirmProfileProposal).not.toHaveBeenCalled()
  })

  it('descartar sigue pudiéndose: es la forma de sacarla', async () => {
    expect((await reject(req(), ctx())).status).toBe(200)
    expect(mocks.rejectProfileProposal).toHaveBeenCalledTimes(1)
  })

  it('una evolución que no existe en este sujeto no tiene propuesta que aceptar', async () => {
    mocks.findSubjectEvolution.mockResolvedValue(null)
    const res = await confirm(req(), ctx())
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'no_pending_proposal' })
    expect(mocks.confirmProfileProposal).not.toHaveBeenCalled()
  })
})

/**
 * La propuesta pendiente se busca en el perfil comparando el identificador como texto; la base
 * lo compara como `uuid`, sin distinguir mayúsculas. Con el identificador en mayúsculas la
 * evolución existía y la propuesta «no estaba»: 409 `no_pending_proposal` con la propuesta a la
 * vista. Al servicio va el identificador como lo guarda la base (la clase del hallazgo de
 * revisión del #178).
 */
describe('propuestas para el perfil — el identificador de la evolución, como lo guarda la base', () => {
  const CANONICAL = 'a3b4c5d6-e7f8-4a1b-9c2d-e3f4a5b6c7d8'

  beforeEach(() => {
    mocks.findSubjectEvolution.mockResolvedValue({ id: CANONICAL, authorUserId: 'user_md', voided: null })
  })

  it.each([
    ['aceptar', confirm, mocks.confirmProfileProposal],
    ['descartar', reject, mocks.rejectProfileProposal],
  ] as const)('%s con el identificador en mayúsculas: al servicio va en minúsculas', async (_name, handler, service) => {
    const res = await handler(req(), ctx(CANONICAL.toUpperCase()))

    expect(res.status).toBe(200)
    expect(service).toHaveBeenCalledTimes(1)
    expect(service).toHaveBeenCalledWith({ orgId: 'org-1', studyId: STUDY, subjectId: SUBJECT, evolutionId: CANONICAL, userId: 'user_md' })
  })
})

describe('aceptar con nombres de medicamento corregidos', () => {
  const call = (body: string | undefined) =>
    confirm(new Request('http://x', { method: 'POST', ...(body === undefined ? {} : { body }) }), { params: Promise.resolve({ id: STUDY, subjectId: SUBJECT, evolutionId: EVO }) })

  it('con cuerpo válido, las correcciones llegan al servicio', async () => {
    const res = await call(JSON.stringify({ medications: [{ from: 'profeno', to: 'Ibuprofeno' }] }))
    expect(res.status).toBe(200)
    expect(mocks.confirmProfileProposal).toHaveBeenCalledWith(expect.objectContaining({ evolutionId: EVO }), { medications: [{ from: 'profeno', to: 'Ibuprofeno' }] })
  })
  it('un cuerpo que no es lo esperado se rechaza y no escribe nada', async () => {
    for (const bad of ['{no es json', JSON.stringify({ medications: [{ from: 'a', to: 'b', dose: 'x' }] }), JSON.stringify({ labs: [] })]) {
      mocks.confirmProfileProposal.mockClear()
      const res = await call(bad)
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'invalid_body' })
      expect(mocks.confirmProfileProposal).not.toHaveBeenCalled()
    }
  })
  it('un medicamento que la propuesta no tiene da 400 con su causa', async () => {
    mocks.confirmProfileProposal.mockRejectedValueOnce(new mocks.ProfileProposalError('invalid_proposal_edit'))
    const res = await call(JSON.stringify({ medications: [{ from: 'actril', to: 'X' }] }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_proposal_edit' })
  })
})
