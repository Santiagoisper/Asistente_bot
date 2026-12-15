import { auth } from '@clerk/nextjs/server'
import { validatePhiStudyAccess, handleApiError } from '@ichtys/auth'
import type { AgendaOverrideReason } from '@ichtys/db/enums'
import { findOrgMember } from '../../../../../../lib/access/org-members'
import { listDelegations } from '../../../../../../lib/access/delegation-service'
import { finalizeAssignmentFields } from '../../../../../../lib/agenda/assignment'
import { dayKeyInZone } from '../../../../../../lib/agenda/agenda-time'
import { updateAgendaItemSchema } from '../../../../../../lib/agenda/agenda-schema'
import { AgendaError, findAgendaItemInStudy, updateAgendaItem } from '../../../../../../lib/agenda/agenda-service'
import { JsonBodyTooLargeError, readJsonBody } from '../../../../../../lib/api/body-limit'
import { auditedWrite } from '../../../../../../lib/audit/audited-write'
import { isOsEnabled } from '../../../../../../lib/flags'
import { loadOrgTimeZone } from '../../../../../../lib/os/org-settings'
import { parseRouteUuid } from '../../../../../../lib/api/route-uuid'
import { clinicalRateLimit } from '../../../../../../lib/security/clinical-rate-limit'

export const runtime = 'nodejs'


/** PATCH — cambia el estado de un turno, lo reprograma o reasigna el médico. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string; itemId: string }> }): Promise<Response> {
  const { id: studyId, itemId: rawItemId } = await params
  const itemId = parseRouteUuid(rawItemId)
  if (!isOsEnabled()) return new Response('Not Found', { status: 404 })

  let access: Awaited<ReturnType<typeof validatePhiStudyAccess>>
  try {
    access = await validatePhiStudyAccess(studyId, { require: 'agenda.manage' })
    const limited = await clinicalRateLimit('study_write', { orgId: access.orgId, userId: access.userId, studyId: access.study.id, req, endpoint: '/api/studies/[id]/agenda/[itemId]' })
    if (limited) return limited
  } catch (err) {
    return handleApiError(err)
  }
  if (!itemId) return Response.json({ error: 'not_found' }, { status: 404 })

  let body: unknown
  try {
    body = await readJsonBody(req)
  } catch (err) {
    if (err instanceof JsonBodyTooLargeError) return new Response('Payload Too Large', { status: 413 })
    return new Response('Bad Request', { status: 400 })
  }
  const parsed = updateAgendaItemSchema.safeParse(body)
  if (!parsed.success) return Response.json({ error: 'invalid_item' }, { status: 400 })

  try {
    const timeZone = await loadOrgTimeZone(access.orgId)
    const reassigned = parsed.data.assignedUserId !== undefined
    let assignment: { assignedUserId: string | null; overrideReason: AgendaOverrideReason | null } | undefined
    let previousAssignedUserId: string | null | undefined

    if (reassigned) {
      const existing = await findAgendaItemInStudy({ orgId: access.orgId, studyId: access.study.id, itemId })
      if (!existing) return Response.json({ error: 'not_found' }, { status: 404 })
      previousAssignedUserId = existing.assignedUserId
      const day = dayKeyInZone(existing.startsAt, timeZone)
      const assignedUserId = parsed.data.assignedUserId ?? null
      if (assignedUserId !== null) {
        const { orgId: clerkOrgId } = await auth()
        if (!clerkOrgId) return new Response('Unauthorized', { status: 401 })
        if (!(await findOrgMember(clerkOrgId, assignedUserId))) return Response.json({ error: 'not_a_member' }, { status: 404 })
        const delegations = await listDelegations({ orgId: access.orgId, studyId: access.study.id }, day)
        const resolved = finalizeAssignmentFields({ kind: existing.kind, delegations, assignedUserId, day, overrideReason: parsed.data.overrideReason })
        if ('error' in resolved) return Response.json({ error: resolved.error }, { status: 409 })
        assignment = resolved
      } else {
        assignment = { assignedUserId: null, overrideReason: null }
      }
    }

    const reassignOnly = reassigned && parsed.data.status === undefined && parsed.data.day === undefined
    const auditAction = reassignOnly ? 'agenda.reassign' : 'agenda.update'

    const updated = await auditedWrite(
      (tx) =>
        updateAgendaItem({
          executor: tx,
          orgId: access.orgId,
          studyId: access.study.id,
          itemId,
          userId: access.userId,
          timeZone,
          patch: parsed.data,
          assignment,
        }),
      (item) => ({
        action: auditAction,
        orgId: access.orgId,
        studyId: access.study.id,
        userId: access.userId,
        resourceType: 'agenda_item',
        resourceId: item.id,
        metadata: {
          status: item.status,
          rescheduledTo: parsed.data.day ?? null,
          ...(reassigned
            ? {
                assignedUserId: item.assignedUserId,
                previousAssignedUserId: previousAssignedUserId ?? null,
                overrideReason: item.assignedOverrideReason,
              }
            : {}),
        },
      }),
    )
    return Response.json(updated)
  } catch (err) {
    if (err instanceof AgendaError) return Response.json({ error: err.code }, { status: 404 })
    return handleApiError(err)
  }
}