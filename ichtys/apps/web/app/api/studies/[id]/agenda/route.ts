import { auth } from '@clerk/nextjs/server'
import { validatePhiStudyAccess, handleApiError } from '@ichtys/auth'
import { findOrgMember } from '../../../../../lib/access/org-members'
import { listDelegations } from '../../../../../lib/access/delegation-service'
import { needsOverrideReason } from '../../../../../lib/agenda/assignment'
import { createAgendaItemSchema } from '../../../../../lib/agenda/agenda-schema'
import { AgendaError, createAgendaItem } from '../../../../../lib/agenda/agenda-service'
import { JsonBodyTooLargeError, readJsonBody } from '../../../../../lib/api/body-limit'
import { auditedWrite } from '../../../../../lib/audit/audited-write'
import { isOsEnabled } from '../../../../../lib/flags'
import { loadOrgTimeZone } from '../../../../../lib/os/org-settings'
import { PhiConfigError } from '../../../../../lib/subjects/phi-fields'
import { clinicalRateLimit } from '../../../../../lib/security/clinical-rate-limit'

export const runtime = 'nodejs'

/**
 * POST — agenda un turno en un estudio. La organización sale del token; el
 * estudio, de la URL; el sujeto (si hay) tiene que ser de ese estudio.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id: studyId } = await params
  if (!isOsEnabled()) return new Response('Not Found', { status: 404 })

  let access: Awaited<ReturnType<typeof validatePhiStudyAccess>>
  try {
    access = await validatePhiStudyAccess(studyId, { require: 'agenda.manage' })
    const limited = await clinicalRateLimit('study_write', { orgId: access.orgId, userId: access.userId, studyId: access.study.id, req, endpoint: '/api/studies/[id]/agenda' })
    if (limited) return limited
  } catch (err) {
    return handleApiError(err)
  }

  let body: unknown
  try {
    body = await readJsonBody(req)
  } catch (err) {
    if (err instanceof JsonBodyTooLargeError) return new Response('Payload Too Large', { status: 413 })
    return new Response('Bad Request', { status: 400 })
  }
  const parsed = createAgendaItemSchema.safeParse(body)
  if (!parsed.success) return Response.json({ error: 'invalid_item' }, { status: 400 })

  try {
    const timeZone = await loadOrgTimeZone(access.orgId)
    const input = parsed.data
    const assignedUserId = input.assignedUserId ?? null
    let overrideReason: NonNullable<typeof input.overrideReason> | null = null
    if (assignedUserId !== null) {
      // El médico tiene que ser de esta organización (la lista de Clerk, igual que al cargar delegaciones).
      const { orgId: clerkOrgId } = await auth()
      if (!clerkOrgId) return new Response('Unauthorized', { status: 401 })
      if (!(await findOrgMember(clerkOrgId, assignedUserId))) return Response.json({ error: 'not_a_member' }, { status: 404 })
      // D2: sin delegación vigente ese día se avisa y se pide el motivo, pero no se bloquea del todo.
      const delegations = await listDelegations({ orgId: access.orgId, studyId: access.study.id }, input.day)
      if (needsOverrideReason(input.kind, delegations, assignedUserId, input.day)) {
        if (!input.overrideReason) return Response.json({ error: 'needs_override_reason' }, { status: 409 })
        overrideReason = input.overrideReason
      }
    }
    // El turno y su registro de auditoría se confirman en la misma transacción (R3).
    const created = await auditedWrite(
      (tx) => createAgendaItem({ executor: tx, orgId: access.orgId, studyId: access.study.id, userId: access.userId, timeZone, input: { ...input, assignedUserId, overrideReason } }),
      (item) => ({
      action: 'agenda.create',
      orgId: access.orgId,
      studyId: access.study.id,
      userId: access.userId,
      resourceType: 'agenda_item',
      resourceId: item.id,
      // Sin título ni notas: pueden traer texto libre.
      metadata: { kind: parsed.data.kind, day: parsed.data.day, hasSubject: parsed.data.subjectId !== null, assignedUserId, overrideReason },
      }),
    )
    return Response.json(created, { status: 201 })
  } catch (err) {
    if (err instanceof AgendaError) return Response.json({ error: err.code }, { status: err.code === 'subject_mismatch' ? 400 : 404 })
    if (err instanceof PhiConfigError) return new Response('Service Unavailable', { status: 503 })
    return handleApiError(err)
  }
}
