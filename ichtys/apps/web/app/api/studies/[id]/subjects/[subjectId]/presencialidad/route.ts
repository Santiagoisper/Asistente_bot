import { handleApiError, validateSubjectAccess } from '@ichtys/auth'
import { clinicalRateLimit } from '../../../../../../../lib/security/clinical-rate-limit'
import { isLocationEvidenceTableMissing } from '../../../../../../../lib/phone-links/location-evidence'
import { presenceViewForSubject } from '../../../../../../../lib/phone-links/presence-view'

export const runtime = 'nodejs'

type Params = { params: Promise<{ id: string; subjectId: string }> }

const ENDPOINT = '/api/studies/[id]/subjects/[subjectId]/presencialidad'

/**
 * GET — la presencialidad del sujeto para la ficha (D26): veredicto, distancia
 * aproximada, motivos y horas de las últimas tomas. La ubicación es evidencia
 * de apoyo, no una verificación legal.
 *
 * Mismos permisos que la ficha: quien no puede ver al sujeto no ve esto. La
 * respuesta NUNCA lleva coordenadas: se descifran y se descartan en el servidor
 * (presence-view); de la posición solo sale el veredicto y, si hubo dos, la
 * distancia aproximada entre ellas. Mientras la migración 0038 no esté aplicada
 * en la base, responde 503 y la tarjeta se oculta.
 */
export async function GET(_req: Request, { params }: Params): Promise<Response> {
  const { id: routeStudyId, subjectId } = await params
  try {
    const access = await validateSubjectAccess(subjectId, routeStudyId)
    const limited = await clinicalRateLimit('record_read', { orgId: access.orgId, userId: access.userId, studyId: access.study.id, endpoint: ENDPOINT })
    if (limited) return limited
    const scope = { orgId: access.orgId, studyId: access.study.id, subjectId: access.subject.id }
    const view = await presenceViewForSubject(scope)
    return Response.json(view, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    if (isLocationEvidenceTableMissing(err)) return Response.json({ error: 'location_evidence_not_ready' }, { status: 503 })
    if (err instanceof Error && err.name === 'PhiConfigError') return Response.json({ error: 'phi_encryption_not_configured' }, { status: 503 })
    return handleApiError(err)
  }
}
