import { handleApiError, validateSubjectAccess } from '@ichtys/auth'
import { db } from '@ichtys/db'
import { parseRouteUuid } from '../../../../../../../../lib/api/route-uuid'
import { txConsultaStore } from '../../../../../../../../lib/consulta/guardado-store'
import { leerConsulta } from '../../../../../../../../lib/consulta/lectura'
import { PhiConfigError } from '../../../../../../../../lib/subjects/phi-fields'

export const runtime = 'nodejs'

type Params = { params: Promise<{ id: string; subjectId: string; consultaId: string }> }

/** GET — la consulta guardada, lista para la pantalla de revisión. Solo lectura: no cambia la consulta, pero deja constancia de quién la miró. */
export async function GET(_req: Request, { params }: Params): Promise<Response> {
  const { id: routeStudyId, subjectId, consultaId: rawConsultaId } = await params
  const consultaId = parseRouteUuid(rawConsultaId)
  try {
    // Ver lo que se va a aprobar exige la misma capacidad que guardarlo y aprobarlo.
    const access = await validateSubjectAccess(subjectId, routeStudyId, { require: 'clinical.author' })
    if (!consultaId) return new Response('Not Found', { status: 404 })

    const scope = { orgId: access.orgId, studyId: access.study.id, subjectId: access.subject.id }
    const result = await db.transaction((tx) => leerConsulta(txConsultaStore(tx, scope), { ...scope, consultaId, actorId: access.userId }))
    if (result.status === 'not_found') return new Response('Not Found', { status: 404 })
    if (result.status === 'corrupt') return Response.json({ error: 'corrupt' }, { status: 500 })
    const { status: _status, ...cuerpo } = result
    return Response.json(cuerpo, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    if (err instanceof PhiConfigError) return Response.json({ error: 'phi_encryption_not_configured' }, { status: 503 })
    return handleApiError(err)
  }
}
