import { handleApiError, validateSubjectAccess } from '@ichtys/auth'
import { z } from 'zod'
import { clinicalRateLimit } from '../../../../../../../../lib/security/clinical-rate-limit'
import { isVisitsTableMissing } from '../../../../../../../../lib/visitas/missing-table'
import { VisitError, voidVisit } from '../../../../../../../../lib/visitas/visit-store'

export const runtime = 'nodejs'

type Params = { params: Promise<{ id: string; subjectId: string }> }

const ENDPOINT = '/api/studies/[id]/subjects/[subjectId]/visitas/anular'

const bodySchema = z.object({
  recordId: z.string().uuid(),
  reason: z.string().trim().min(5).max(500),
})

/**
 * POST — anula el registro de una visita (la fila original no se toca: se agrega una de anulación con el
 * motivo, cifrado, y quién y cuándo). Después de anular, esa visita vuelve a poder registrarse.
 */
export async function POST(req: Request, { params }: Params): Promise<Response> {
  const { id: routeStudyId, subjectId } = await params
  try {
    const access = await validateSubjectAccess(subjectId, routeStudyId, { require: 'clinical.author' })
    const limited = await clinicalRateLimit('evolution_write', { orgId: access.orgId, userId: access.userId, studyId: access.study.id, req, endpoint: ENDPOINT })
    if (limited) return limited
    const parsed = bodySchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return Response.json({ error: 'invalid_body' }, { status: 400 })
    const created = await voidVisit({
      scope: { orgId: access.orgId, studyId: access.study.id, subjectId: access.subject.id },
      userId: access.userId,
      recordId: parsed.data.recordId,
      reason: parsed.data.reason,
    })
    return Response.json({ id: created.id }, { status: 201, headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    if (isVisitsTableMissing(err)) return Response.json({ error: 'visits_not_ready' }, { status: 503 })
    if (err instanceof VisitError) {
      const status = err.code === 'already_voided' ? 409 : err.code === 'record_not_found' || err.code === 'subject_not_found' ? 404 : 422
      return Response.json({ error: err.code }, { status })
    }
    if (err instanceof Error && err.name === 'PhiConfigError') return Response.json({ error: 'phi_encryption_not_configured' }, { status: 503 })
    return handleApiError(err)
  }
}
