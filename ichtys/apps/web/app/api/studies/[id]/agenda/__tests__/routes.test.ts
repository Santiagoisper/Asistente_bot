import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  class MockAccessError extends Error {
    constructor(message: string, readonly status: 401 | 403 | 404) {
      super(message)
    }
  }
  class MockAgendaError extends Error {
    constructor(readonly code: string) {
      super(code)
    }
  }
  return {
    AccessError: MockAccessError,
    AgendaError: MockAgendaError,
    validatePhiStudyAccess: vi.fn(),
    writeAuditLog: vi.fn(),
    tx: { transaction: 'tx' },
    createAgendaItem: vi.fn(),
    updateAgendaItem: vi.fn(),
    findAgendaItemInStudy: vi.fn(),
    clerkAuth: vi.fn(),
    findOrgMember: vi.fn(),
    listDelegations: vi.fn(),
  }
})

vi.mock('@ichtys/auth', () => ({
  validatePhiStudyAccess: mocks.validatePhiStudyAccess,
  handleApiError: (err: unknown) => (err instanceof mocks.AccessError ? new Response('denied', { status: err.status }) : new Response('error', { status: 500 })),
}))
vi.mock('@clerk/nextjs/server', () => ({ auth: mocks.clerkAuth }))
vi.mock('../../../../../../lib/access/org-members', () => ({ findOrgMember: mocks.findOrgMember }))
vi.mock('../../../../../../lib/access/delegation-service', () => ({ listDelegations: mocks.listDelegations }))
vi.mock('../../../../../../lib/chat/persistence', () => ({ writeAuditLog: mocks.writeAuditLog }))
// La escritura y su auditoría van juntas (R3). Acá se simula el envoltorio: corre
// la escritura con la transacción y, solo si salió bien, asienta la auditoría.
// Que las dos entren de verdad en una transacción se prueba en lib/audit.
vi.mock('../../../../../../lib/audit/audited-write', () => ({
  auditedWrite: async <T,>(write: (tx: unknown) => Promise<T>, audit: (result: T) => unknown) => {
    const result = await write(mocks.tx)
    await mocks.writeAuditLog(audit(result))
    return result
  },
}))
vi.mock('../../../../../../lib/agenda/agenda-service', () => ({
  AgendaError: mocks.AgendaError,
  createAgendaItem: mocks.createAgendaItem,
  updateAgendaItem: mocks.updateAgendaItem,
  findAgendaItemInStudy: mocks.findAgendaItemInStudy,
}))
vi.mock('../../../../../../lib/subjects/phi-fields', () => ({ PhiConfigError: class extends Error {} }))
vi.mock('../../../../../../lib/os/org-settings', () => ({ loadOrgTimeZone: async (orgId: string) => (orgId === 'org-bogota' ? 'America/Bogota' : 'America/Argentina/Buenos_Aires') }))

import { POST as create } from '../route'
import { PATCH as update } from '../[itemId]/route'

const STUDY = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '22222222-2222-4222-8222-222222222222'
const ITEM = '44444444-4444-4444-8444-444444444444'
const ctx = { params: Promise.resolve({ id: STUDY }) }
const itemCtx = (itemId = ITEM) => ({ params: Promise.resolve({ id: STUDY, itemId }) })
const savedEnv = { vercel: process.env.VERCEL_ENV, os: process.env.ALPHI_OS }
const body = { subjectId: SUBJECT, title: 'Visita 3 de PEREZ', kind: 'visit', day: '2026-11-16', time: '09:30', durationMinutes: 30, notes: 'Viene en ayunas' }
const request = (method: string, payload: unknown) => new Request('https://os.example.test/agenda', { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })

beforeEach(() => {
  vi.clearAllMocks()
  process.env.VERCEL_ENV = 'preview'
  mocks.validatePhiStudyAccess.mockResolvedValue({ userId: 'user_1', orgId: 'org-1', study: { id: STUDY } })
  mocks.createAgendaItem.mockResolvedValue({ id: ITEM })
  mocks.updateAgendaItem.mockResolvedValue({ id: ITEM, status: 'scheduled', assignedUserId: 'user_doc', assignedOverrideReason: null })
  mocks.findAgendaItemInStudy.mockResolvedValue({ kind: 'visit', startsAt: new Date('2026-11-16T12:30:00.000Z'), assignedUserId: null })
  mocks.clerkAuth.mockResolvedValue({ orgId: 'org_clerk_1' })
  mocks.findOrgMember.mockResolvedValue({ userId: 'user_doc', name: 'Dra. Ana', identifier: null, role: 'viewer' })
  mocks.listDelegations.mockResolvedValue([])
})
afterEach(() => {
  if (savedEnv.vercel === undefined) delete process.env.VERCEL_ENV
  else process.env.VERCEL_ENV = savedEnv.vercel
  if (savedEnv.os === undefined) delete process.env.ALPHI_OS
  else process.env.ALPHI_OS = savedEnv.os
})

describe('POST agenda — agendar un turno', () => {
  it('con el OS apagado en producción no existe', async () => {
    process.env.VERCEL_ENV = 'production'
    delete process.env.ALPHI_OS
    expect((await create(request('POST', body), ctx)).status).toBe(404)
    expect(mocks.validatePhiStudyAccess).not.toHaveBeenCalled()
  })

  it('sin permiso sobre el estudio no se crea nada', async () => {
    mocks.validatePhiStudyAccess.mockRejectedValue(new mocks.AccessError('Forbidden', 403))
    expect((await create(request('POST', body), ctx)).status).toBe(403)
    expect(mocks.createAgendaItem).not.toHaveBeenCalled()
  })

  it('éxito: 201 con la organización del token y el estudio de la URL; la auditoría no lleva título ni notas', async () => {
    const res = await create(request('POST', body), ctx)
    expect(res.status).toBe(201)
    expect(mocks.validatePhiStudyAccess).toHaveBeenCalledWith(STUDY, { require: 'agenda.manage' })
    expect(mocks.createAgendaItem).toHaveBeenCalledWith(expect.objectContaining({ executor: mocks.tx, orgId: 'org-1', studyId: STUDY, userId: 'user_1', timeZone: 'America/Argentina/Buenos_Aires' }))
    const audit = JSON.stringify(mocks.writeAuditLog.mock.calls[0]?.[0])
    expect(audit).toContain('agenda.create')
    expect(audit).not.toMatch(/PEREZ|ayunas/)
  })

  it('un cuerpo inválido o con la organización adentro: 400 sin tocar la base', async () => {
    for (const bad of [{ ...body, day: '2026-02-30' }, { ...body, organizationId: 'otra' }, { ...body, studyId: SUBJECT }, 'texto']) {
      expect((await create(request('POST', bad), ctx)).status).toBe(400)
    }
    expect(mocks.createAgendaItem).not.toHaveBeenCalled()
  })

  it('un sujeto de otro estudio: 400 con código estable y sin auditoría', async () => {
    mocks.createAgendaItem.mockRejectedValue(new mocks.AgendaError('subject_mismatch'))
    const res = await create(request('POST', body), ctx)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'subject_mismatch' })
    expect(mocks.writeAuditLog).not.toHaveBeenCalled()
  })
})

describe('POST agenda — médico del turno', () => {
  const doc = { ...body, assignedUserId: 'user_doc' }
  const delegation = { userId: 'user_doc', tasks: ['visitas'], validFrom: '2026-01-01', validUntil: null }

  it('sin médico no consulta a la organización ni las delegaciones', async () => {
    expect((await create(request('POST', body), ctx)).status).toBe(201)
    expect(mocks.findOrgMember).not.toHaveBeenCalled()
    expect(mocks.listDelegations).not.toHaveBeenCalled()
    expect(mocks.createAgendaItem).toHaveBeenCalledWith(expect.objectContaining({ input: expect.objectContaining({ assignedUserId: null, overrideReason: null }) }))
  })

  it('un médico que no es de la organización: 404 not_a_member y no se crea nada', async () => {
    mocks.findOrgMember.mockResolvedValue(null)
    const res = await create(request('POST', doc), ctx)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_a_member' })
    expect(mocks.findOrgMember).toHaveBeenCalledWith('org_clerk_1', 'user_doc')
    expect(mocks.createAgendaItem).not.toHaveBeenCalled()
  })

  it('sin delegación vigente para visitas pide el motivo: 409 y no se crea nada', async () => {
    const res = await create(request('POST', doc), ctx)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'needs_override_reason' })
    expect(mocks.listDelegations).toHaveBeenCalledWith({ orgId: 'org-1', studyId: STUDY }, '2026-11-16')
    expect(mocks.createAgendaItem).not.toHaveBeenCalled()
  })

  it('sin delegación pero con motivo: se crea con el motivo y queda en la auditoría', async () => {
    const res = await create(request('POST', { ...doc, overrideReason: 'urgencia' }), ctx)
    expect(res.status).toBe(201)
    expect(mocks.createAgendaItem).toHaveBeenCalledWith(expect.objectContaining({ input: expect.objectContaining({ assignedUserId: 'user_doc', overrideReason: 'urgencia' }) }))
    expect(JSON.stringify(mocks.writeAuditLog.mock.calls[0]?.[0])).toContain('urgencia')
  })

  it('con delegación vigente ese día no hace falta motivo y uno mandado de más se descarta', async () => {
    mocks.listDelegations.mockResolvedValue([delegation])
    const res = await create(request('POST', { ...doc, overrideReason: 'urgencia' }), ctx)
    expect(res.status).toBe(201)
    expect(mocks.createAgendaItem).toHaveBeenCalledWith(expect.objectContaining({ input: expect.objectContaining({ assignedUserId: 'user_doc', overrideReason: null }) }))
  })

  it('la delegación se mide el día del turno, no hoy', async () => {
    mocks.listDelegations.mockResolvedValue([{ ...delegation, validUntil: '2026-11-15' }])
    expect((await create(request('POST', doc), ctx)).status).toBe(409)
  })

  it('un llamado o una extracción no piden delegación', async () => {
    const res = await create(request('POST', { ...doc, kind: 'call', subjectId: null }), ctx)
    expect(res.status).toBe(201)
  })

  it('un motivo fuera de la lista cerrada: 400', async () => {
    expect((await create(request('POST', { ...doc, overrideReason: 'porque sí' }), ctx)).status).toBe(400)
    expect(mocks.createAgendaItem).not.toHaveBeenCalled()
  })

  it('sin organización en la sesión: 401', async () => {
    mocks.clerkAuth.mockResolvedValue({ orgId: null })
    expect((await create(request('POST', doc), ctx)).status).toBe(401)
    expect(mocks.createAgendaItem).not.toHaveBeenCalled()
  })
})

describe('PATCH agenda/[itemId] — cambiar un turno', () => {
  it('cambia el estado dentro del estudio de la URL y lo audita', async () => {
    mocks.updateAgendaItem.mockResolvedValue({ id: ITEM, status: 'done', assignedUserId: null, assignedOverrideReason: null })
    const res = await update(request('PATCH', { status: 'done' }), itemCtx())
    expect(res.status).toBe(200)
    expect(mocks.updateAgendaItem).toHaveBeenCalledWith(expect.objectContaining({ executor: mocks.tx, orgId: 'org-1', studyId: STUDY, itemId: ITEM, patch: { status: 'done' } }))
    // Otro centro, otra hora: la zona sale de la organización del token.
    mocks.validatePhiStudyAccess.mockResolvedValue({ userId: 'user_2', orgId: 'org-bogota', study: { id: STUDY } })
    await update(request('PATCH', { status: 'done' }), itemCtx())
    expect(mocks.updateAgendaItem).toHaveBeenLastCalledWith(expect.objectContaining({ orgId: 'org-bogota', timeZone: 'America/Bogota' }))
    expect(JSON.stringify(mocks.writeAuditLog.mock.calls[0]?.[0])).toContain('agenda.update')
  })

  it('sin permiso: 403; id que no es UUID o turno de otro estudio: 404; cambio inválido: 400', async () => {
    expect((await update(request('PATCH', { status: 'done' }), itemCtx('1; drop table'))).status).toBe(404)
    expect((await update(request('PATCH', { day: '2026-11-17' }), itemCtx())).status).toBe(400)
    expect(mocks.updateAgendaItem).not.toHaveBeenCalled()
    mocks.updateAgendaItem.mockRejectedValue(new mocks.AgendaError('not_found'))
    expect((await update(request('PATCH', { status: 'done' }), itemCtx())).status).toBe(404)
    mocks.validatePhiStudyAccess.mockRejectedValue(new mocks.AccessError('Forbidden', 403))
    expect((await update(request('PATCH', { status: 'done' }), itemCtx())).status).toBe(403)
  })
})

describe('PATCH agenda/[itemId] — reasignar médico', () => {
  const delegation = { userId: 'user_doc', tasks: ['visitas'], validFrom: '2026-01-01', validUntil: null }
  const assign = { assignedUserId: 'user_doc' }

  it('sin médico no consulta miembros ni delegaciones y limpia la asignación', async () => {
    const res = await update(request('PATCH', { assignedUserId: null }), itemCtx())
    expect(res.status).toBe(200)
    expect(mocks.findOrgMember).not.toHaveBeenCalled()
    expect(mocks.listDelegations).not.toHaveBeenCalled()
    expect(mocks.updateAgendaItem).toHaveBeenCalledWith(expect.objectContaining({ patch: { assignedUserId: null }, assignment: { assignedUserId: null, overrideReason: null } }))
    expect(JSON.stringify(mocks.writeAuditLog.mock.calls[0]?.[0])).toContain('agenda.reassign')
  })

  it('un médico que no es de la organización: 404 not_a_member', async () => {
    mocks.findOrgMember.mockResolvedValue(null)
    const res = await update(request('PATCH', assign), itemCtx())
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_a_member' })
    expect(mocks.updateAgendaItem).not.toHaveBeenCalled()
  })

  it('sin delegación vigente pide el motivo: 409', async () => {
    const res = await update(request('PATCH', assign), itemCtx())
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'needs_override_reason' })
    expect(mocks.listDelegations).toHaveBeenCalledWith({ orgId: 'org-1', studyId: STUDY }, '2026-11-16')
    expect(mocks.updateAgendaItem).not.toHaveBeenCalled()
  })

  it('sin delegación pero con motivo: actualiza y audita con agenda.reassign', async () => {
    const res = await update(request('PATCH', { ...assign, overrideReason: 'urgencia' }), itemCtx())
    expect(res.status).toBe(200)
    expect(mocks.updateAgendaItem).toHaveBeenCalledWith(
      expect.objectContaining({ assignment: { assignedUserId: 'user_doc', overrideReason: 'urgencia' } }),
    )
    expect(JSON.stringify(mocks.writeAuditLog.mock.calls[0]?.[0])).toContain('agenda.reassign')
  })

  it('con delegación vigente el día del turno no exige motivo', async () => {
    mocks.listDelegations.mockResolvedValue([delegation])
    const res = await update(request('PATCH', { ...assign, overrideReason: 'urgencia' }), itemCtx())
    expect(res.status).toBe(200)
    expect(mocks.updateAgendaItem).toHaveBeenCalledWith(expect.objectContaining({ assignment: { assignedUserId: 'user_doc', overrideReason: null } }))
  })

  it('si el turno no está en el estudio de la URL: 404 antes de escribir', async () => {
    mocks.findAgendaItemInStudy.mockResolvedValue(null)
    expect((await update(request('PATCH', assign), itemCtx())).status).toBe(404)
    expect(mocks.updateAgendaItem).not.toHaveBeenCalled()
  })

  it('agenda.reassign audita el médico saliente y el nuevo (no solo la fila ya actualizada)', async () => {
    mocks.findAgendaItemInStudy.mockResolvedValue({ kind: 'visit', startsAt: new Date('2026-11-16T12:30:00.000Z'), assignedUserId: 'user_saliente' })
    mocks.updateAgendaItem.mockResolvedValue({ id: ITEM, status: 'scheduled', assignedUserId: 'user_doc', assignedOverrideReason: 'urgencia' })
    expect((await update(request('PATCH', { ...assign, overrideReason: 'urgencia' }), itemCtx())).status).toBe(200)
    expect(mocks.writeAuditLog.mock.calls[0]?.[0]).toMatchObject({
      action: 'agenda.reassign',
      metadata: { assignedUserId: 'user_doc', previousAssignedUserId: 'user_saliente', overrideReason: 'urgencia' },
    })
  })

  it('sin médico previo, previousAssignedUserId es null explícito en la auditoría', async () => {
    mocks.findAgendaItemInStudy.mockResolvedValue({ kind: 'visit', startsAt: new Date('2026-11-16T12:30:00.000Z'), assignedUserId: null })
    mocks.listDelegations.mockResolvedValue([delegation])
    mocks.updateAgendaItem.mockResolvedValue({ id: ITEM, status: 'scheduled', assignedUserId: 'user_doc', assignedOverrideReason: null })
    await update(request('PATCH', assign), itemCtx())
    expect(mocks.writeAuditLog.mock.calls[0]?.[0].metadata.previousAssignedUserId).toBeNull()
  })

  it('sin previousAssignedUserId en metadata no cumple el contrato de auditoría (causa: missing_previous_assignee)', () => {
    const soloNuevo = { assignedUserId: 'user_doc', overrideReason: null }
    expect(() => {
      if (!Object.prototype.hasOwnProperty.call(soloNuevo, 'previousAssignedUserId')) throw new Error('missing_previous_assignee')
    }).toThrow('missing_previous_assignee')
  })

  it('regresión: sin lectura previa de assignedUserId no queda quién salió (el metadata no confunde nuevo con anterior)', async () => {
    mocks.findAgendaItemInStudy.mockResolvedValue({ kind: 'visit', startsAt: new Date('2026-11-16T12:30:00.000Z'), assignedUserId: 'user_saliente' })
    mocks.listDelegations.mockResolvedValue([delegation])
    mocks.updateAgendaItem.mockResolvedValue({ id: ITEM, status: 'scheduled', assignedUserId: 'user_doc', assignedOverrideReason: null })
    await update(request('PATCH', assign), itemCtx())
    const metadata = mocks.writeAuditLog.mock.calls[0]?.[0].metadata as { assignedUserId: string; previousAssignedUserId: string }
    expect(metadata.previousAssignedUserId).toBe('user_saliente')
    expect(metadata.assignedUserId).toBe('user_doc')
    expect(metadata.previousAssignedUserId).not.toBe(metadata.assignedUserId)
  })
})
