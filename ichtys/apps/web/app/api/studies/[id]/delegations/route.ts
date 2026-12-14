import { AccessError, handleApiError } from '@ichtys/auth'
import { auth } from '@clerk/nextjs/server'
import { dayKeyInZone } from '../../../../../lib/agenda/agenda-time'
import { findOrgMember } from '../../../../../lib/access/org-members'
import { resolveOrgAccessContext } from '../../../../../lib/access/org-context'
import { canManageOrgAccess } from '../../../../../lib/access/permissions'
import { createDelegationSchema } from '../../../../../lib/access/delegation-schema'
import { DelegationServiceError, grantDelegation, listDelegations } from '../../../../../lib/access/delegation-service'
import { JsonBodyTooLargeError, readJsonBody } from '../../../../../lib/api/body-limit'
import { parseRouteUuid } from '../../../../../lib/api/route-uuid'
import { auditedWrite } from '../../../../../lib/audit/audited-write'
import { loadOrgTimeZone } from '../../../../../lib/os/org-settings'
import { clinicalRateLimit } from '../../../../../lib/security/clinical-rate-limit'

export const runtime = 'nodejs'

/**
 * Delegaciones del equipo de un estudio (docs/decisions/delegacion-equipo-estudio.md). Las carga solo quien
 * administra accesos (decisión D1): nunca el propio delegado. No autorizan ni bloquean nada por sí solas.
 */

/** GET — las delegaciones no dadas de baja del estudio, con su estado de hoy. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const studyId = parseRouteUuid((await params).id)
    const context = await resolveOrgAccessContext()
    if (!canManageOrgAccess(context.access)) throw new AccessError('Insufficient role', 403)
    if (!studyId) return Response.json({ error: 'study_not_found' }, { status: 404 })

    const today = dayKeyInZone(new Date(), await loadOrgTimeZone(context.orgId))
    const delegations = await listDelegations({ orgId: context.orgId, studyId }, today)
    return Response.json({ delegations })
  } catch (err) {
    return handleApiError(err)
  }
}

/** POST — otorga una delegación. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const studyId = parseRouteUuid((await params).id)
    const context = await resolveOrgAccessContext()
    if (!canManageOrgAccess(context.access)) throw new AccessError('Insufficient role', 403)
    const limited = await clinicalRateLimit('admin_write', {
      orgId: context.orgId,
      userId: context.userId,
      req,
      endpoint: '/api/studies/[id]/delegations',
    })
    if (limited) return limited
    if (!studyId) return Response.json({ error: 'study_not_found' }, { status: 404 })

    let raw: unknown
    try {
      raw = await readJsonBody(req)
    } catch (err) {
      if (err instanceof JsonBodyTooLargeError) return new Response('Payload Too Large', { status: 413 })
      return Response.json({ error: 'invalid_input' }, { status: 400 })
    }
    const parsed = createDelegationSchema.safeParse(raw)
    if (!parsed.success) return Response.json({ error: 'invalid_input' }, { status: 400 })
    const input = parsed.data

    // D1: nadie se carga una delegación a sí mismo.
    if (input.userId === context.userId) return Response.json({ error: 'self_delegation' }, { status: 403 })

    const { orgId: clerkOrgId } = await auth()
    if (!clerkOrgId) throw new AccessError('Unauthorized', 401)
    const member = await findOrgMember(clerkOrgId, input.userId)
    if (!member) return Response.json({ error: 'not_a_member' }, { status: 404 })

    const created = await auditedWrite(
      (tx) => grantDelegation(tx, { scope: { orgId: context.orgId, studyId }, actorId: context.userId, input }),
      (outcome) => ({
        action: 'study_delegation.granted',
        orgId: context.orgId,
        studyId,
        userId: context.userId,
        resourceType: 'study_delegation',
        resourceId: outcome.id,
        // Solo listas cerradas y fechas: sin texto libre (R3).
        metadata: {
          memberUserId: input.userId,
          studyRole: input.studyRole,
          tasks: input.tasks,
          validFrom: input.validFrom,
          validUntil: input.validUntil,
          origin: input.origin,
        },
      }),
    )
    return Response.json({ id: created.id }, { status: 201 })
  } catch (err) {
    if (err instanceof DelegationServiceError) return Response.json({ error: err.code }, { status: 404 })
    return handleApiError(err)
  }
}
