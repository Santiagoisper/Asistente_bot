import { AccessError, handleApiError } from '@ichtys/auth'
import { resolveOrgAccessContext } from '../../../../../../lib/access/org-context'
import { canManageOrgAccess } from '../../../../../../lib/access/permissions'
import { DelegationServiceError, revokeDelegation } from '../../../../../../lib/access/delegation-service'
import { parseRouteUuid } from '../../../../../../lib/api/route-uuid'
import { auditedWrite } from '../../../../../../lib/audit/audited-write'
import { clinicalRateLimit } from '../../../../../../lib/security/clinical-rate-limit'

export const runtime = 'nodejs'

/**
 * DELETE — da de baja una delegación: agrega una fila de baja que apunta a la original, que no se toca.
 * Solo quien administra accesos (decisión D1).
 */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string; delegationId: string }> }): Promise<Response> {
  try {
    const { id, delegationId: rawDelegationId } = await params
    const studyId = parseRouteUuid(id)
    const delegationId = parseRouteUuid(rawDelegationId)
    const context = await resolveOrgAccessContext()
    if (!canManageOrgAccess(context.access)) throw new AccessError('Insufficient role', 403)
    const limited = await clinicalRateLimit('admin_write', {
      orgId: context.orgId,
      userId: context.userId,
      req,
      endpoint: '/api/studies/[id]/delegations/[delegationId]',
    })
    if (limited) return limited
    if (!studyId || !delegationId) return Response.json({ error: 'not_found' }, { status: 404 })

    const revoked = await auditedWrite(
      (tx) => revokeDelegation(tx, { scope: { orgId: context.orgId, studyId }, actorId: context.userId, delegationId }),
      (outcome) => ({
        action: 'study_delegation.revoked',
        orgId: context.orgId,
        studyId,
        userId: context.userId,
        resourceType: 'study_delegation',
        resourceId: outcome.id,
        metadata: { memberUserId: outcome.userId, revokesId: delegationId },
      }),
    )
    return Response.json({ id: revoked.id })
  } catch (err) {
    if (err instanceof DelegationServiceError) {
      return Response.json({ error: err.code }, { status: err.code === 'already_revoked' ? 409 : 404 })
    }
    return handleApiError(err)
  }
}
