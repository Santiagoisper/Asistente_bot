import { handleApiError, validateSubjectAccess } from '@ichtys/auth'
import { db } from '@ichtys/db'
import { z } from 'zod'
import { JsonBodyTooLargeError, readJsonBody } from '../../../../../../../../../lib/api/body-limit'
import { parseRouteUuid } from '../../../../../../../../../lib/api/route-uuid'
import { crearEvolucionDeConsulta } from '../../../../../../../../../lib/consulta/evolucion'
import { txEvolucionStore } from '../../../../../../../../../lib/consulta/evolucion-store'
import { getOrCreateRequestId } from '../../../../../../../../../lib/observability/logger'
import { clinicalRateLimit } from '../../../../../../../../../lib/security/clinical-rate-limit'
import { PhiConfigError } from '../../../../../../../../../lib/subjects/phi-fields'
import { proposeProfileFromEvolution } from '../../../../../../../../../lib/subjects/patient-profile-service'
import { loadStudyVisitLabels } from '../../../../../../../../../lib/subjects/study-visit-names'

export const runtime = 'nodejs'

type Params = { params: Promise<{ id: string; subjectId: string; consultaId: string }> }

const ENDPOINT = '/api/studies/[id]/subjects/[subjectId]/consultas/[consultaId]/evolucion'

/** Solo el rótulo de visita. El texto sale de la revisión aprobada, nunca del cuerpo. */
const crearEvolucionInput = z.object({ visitLabel: z.string().max(100).optional() }).strict()

/** POST — crea la evolución clínica de una consulta aprobada. Una sola vez, solo quien la aprobó. */
export async function POST(req: Request, { params }: Params): Promise<Response> {
  const requestId = getOrCreateRequestId(req)
  const { id: routeStudyId, subjectId, consultaId: rawConsultaId } = await params
  const consultaId = parseRouteUuid(rawConsultaId)
  try {
    const access = await validateSubjectAccess(subjectId, routeStudyId, { require: 'clinical.author' })
    if (!consultaId) return new Response('Not Found', { status: 404 })

    const limited = await clinicalRateLimit('evolution_write', { orgId: access.orgId, userId: access.userId, studyId: access.study.id, req, endpoint: ENDPOINT })
    if (limited) return limited

    let body: unknown
    try {
      body = await readJsonBody(req)
    } catch (err) {
      if (err instanceof JsonBodyTooLargeError) return new Response('Payload Too Large', { status: 413 })
      return new Response('Bad Request', { status: 400 })
    }
    const parsed = crearEvolucionInput.safeParse(body)
    if (!parsed.success) return new Response('Bad Request', { status: 400 })

    const scope = { orgId: access.orgId, studyId: access.study.id, subjectId: access.subject.id }
    const protocolVisitLabels = await loadStudyVisitLabels({ orgId: scope.orgId, studyId: scope.studyId })
    const visitLabel = parsed.data.visitLabel?.trim() || null
    const result = await db.transaction((tx) =>
      crearEvolucionDeConsulta(txEvolucionStore(tx, scope), { ...scope, actorId: access.userId, consultaId, visitLabel, protocolVisitLabels }),
    )
    if (result.status === 'not_found') return new Response('Not Found', { status: 404 })
    if (result.status === 'not_approver') return Response.json({ error: 'not_approver' }, { status: 403 })
    if (result.status === 'not_approved') return Response.json({ error: 'not_approved' }, { status: 409 })
    if (result.status === 'already_created') return Response.json({ error: 'already_created' }, { status: 409 })
    if (result.status === 'invalid_visit_label') return Response.json({ error: 'invalid_visit_label' }, { status: 400 })
    if (result.status === 'corrupt') return Response.json({ error: 'corrupt' }, { status: 500 })

    // Lo extraído no modifica el perfil: queda como propuesta para que una persona la acepte (R6).
    let profileProposal: 'pending' | 'none' | 'failed' = 'none'
    try {
      const { factCount } = await proposeProfileFromEvolution({ ...scope, evolutionId: result.evolutionId, evolutionContent: result.content, userId: access.userId })
      if (factCount > 0) profileProposal = 'pending'
    } catch {
      profileProposal = 'failed'
      console.error('[consulta.evolution.create] profile_refresh_failed', { code: 'profile_refresh_failed', requestId, studyId: scope.studyId, subjectId: scope.subjectId })
    }
    return Response.json({ status: 'created', evolutionId: result.evolutionId, piiWarnings: result.piiWarnings, profileProposal }, { status: 201 })
  } catch (err) {
    if (err instanceof PhiConfigError) return Response.json({ error: 'phi_encryption_not_configured' }, { status: 503 })
    return handleApiError(err)
  }
}
