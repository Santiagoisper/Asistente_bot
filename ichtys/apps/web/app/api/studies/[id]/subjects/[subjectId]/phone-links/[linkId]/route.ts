import { handleApiError, validateSubjectAccess } from '@ichtys/auth'
import { db } from '@ichtys/db'
import { insertAuditLog } from '../../../../../../../../lib/audit/audited-write'
import { parseRouteUuid } from '../../../../../../../../lib/api/route-uuid'
import {
  PhoneLinkError,
  expirePayloadWithAudit,
  isPayloadExpired,
  loadPhoneLinkScoped,
} from '../../../../../../../../lib/phone-links/service'
import { findPhoneLinkPayload, revokePhoneLink } from '../../../../../../../../lib/phone-links/store'
import { clinicalRateLimit } from '../../../../../../../../lib/security/clinical-rate-limit'

export const runtime = 'nodejs'

type Params = { params: Promise<{ id: string; subjectId: string; linkId: string }> }

const ENDPOINT = '/api/studies/[id]/subjects/[subjectId]/phone-links/[linkId]'

const notFound = () => new Response('Not Found', { status: 404 })

/**
 * GET — el estado de un enlace: para qué la computadora pregunta cada dos
 * segundos mientras espera al teléfono (D26). `{status, hasPayload}` y nada
 * más. Los enlaces vencidos y revocados son estados válidos de esta
 * respuesta, no errores; el vencimiento perezoso marca acá los sobres que
 * el teléfono envió y nadie retiró: el polling ES la limpieza.
 */
export async function GET(_req: Request, { params }: Params): Promise<Response> {
  const { id: routeStudyId, subjectId, linkId: rawLinkId } = await params
  try {
    const access = await validateSubjectAccess(subjectId, routeStudyId)
    const limited = await clinicalRateLimit('record_read', { orgId: access.orgId, userId: access.userId, studyId: access.study.id, endpoint: ENDPOINT })
    if (limited) return limited

    const linkId = parseRouteUuid(rawLinkId)
    if (!linkId) return notFound()

    const now = new Date()
    const status = await db.transaction(async (tx) => {
      try {
        const link = await loadPhoneLinkScoped(
          tx,
          { orgId: access.orgId, studyId: access.study.id, subjectId: access.subject.id },
          linkId,
          now,
          { actor: access.userId },
        )
        if (link.status === 'received') {
          const payload = await findPhoneLinkPayload(tx, link.id)
          if (!payload || isPayloadExpired(payload, now)) {
            // Llegó y nadie lo retiró a tiempo: el contenido se destruye y queda registrado.
            await expirePayloadWithAudit(tx, link, access.userId)
            return { status: 'expired' as const, hasPayload: false }
          }
          return { status: link.status, hasPayload: true }
        }
        return { status: link.status, hasPayload: false }
      } catch (err) {
        if (err instanceof PhoneLinkError) {
          // Vencido y revocado son estados de la respuesta, no rechazos de esta ruta.
          if (err.code === 'link_expired') return { status: 'expired' as const, hasPayload: false }
          if (err.code === 'link_revoked') return { status: 'revoked' as const, hasPayload: false }
          return err
        }
        throw err
      }
    })

    if (status instanceof PhoneLinkError) {
      return Response.json({ error: status.code }, { status: status.status })
    }
    return Response.json(status, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return handleApiError(err)
  }
}

/**
 * DELETE — revoca el enlace: lo cancela antes de que el teléfono lo use, o
 * destruye lo que llegó y no se retiró. Revocar lo ya retirado no tiene
 * sentido (el contenido ya está en la computadora) y se dice con su causa
 * exacta; revocar dos veces es lo mismo que una (idempotente), sin segundo
 * registro porque nada cambió.
 */
export async function DELETE(_req: Request, { params }: Params): Promise<Response> {
  const { id: routeStudyId, subjectId, linkId: rawLinkId } = await params
  try {
    const access = await validateSubjectAccess(subjectId, routeStudyId, { require: 'clinical.author' })
    const limited = await clinicalRateLimit('study_write', { orgId: access.orgId, userId: access.userId, studyId: access.study.id, endpoint: ENDPOINT })
    if (limited) return limited

    const linkId = parseRouteUuid(rawLinkId)
    if (!linkId) return notFound()

    const now = new Date()
    const outcome = await db.transaction(async (tx) => {
      try {
        const link = await loadPhoneLinkScoped(
          tx,
          { orgId: access.orgId, studyId: access.study.id, subjectId: access.subject.id },
          linkId,
          now,
          { actor: access.userId },
        )
        if (link.status === 'consumed') throw new PhoneLinkError('link_consumed', 409)
        const hadPayload = link.status === 'received'
        await revokePhoneLink(tx, link)
        await insertAuditLog(tx, {
          action: 'phone_link.revoke',
          orgId: access.orgId,
          studyId: access.study.id,
          userId: access.userId,
          resourceType: 'phone_link',
          resourceId: link.id,
          // Sin contenido clínico: propósito y si llegó a entrar algo.
          metadata: { purpose: link.purpose, subjectId: access.subject.id, hadPayload },
        })
        return { ok: true as const, status: 'revoked' as const }
      } catch (err) {
        if (err instanceof PhoneLinkError) {
          // Ya estaba revocado: nada cambió y se responde lo mismo, sin segundo registro.
          if (err.code === 'link_revoked') return { ok: true as const, status: 'revoked' as const }
          return { ok: false as const, rejection: err }
        }
        throw err
      }
    })
    if (!outcome.ok) return Response.json({ error: outcome.rejection.code }, { status: outcome.rejection.status })
    return Response.json({ status: outcome.status })
  } catch (err) {
    return handleApiError(err)
  }
}
