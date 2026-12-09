import { handleApiError, validateSubjectAccess } from '@ichtys/auth'
import { db } from '@ichtys/db'
import { crearConsulta } from '../../../../../../../lib/consulta/guardado'
import { listarConsultas, txConsultaStore } from '../../../../../../../lib/consulta/guardado-store'
import { armarConsultaSimulada } from '../../../../../../../lib/consulta/simulada'
import { clinicalRateLimit } from '../../../../../../../lib/security/clinical-rate-limit'
import { PhiConfigError } from '../../../../../../../lib/subjects/phi-fields'

export const runtime = 'nodejs'

type Params = { params: Promise<{ id: string; subjectId: string }> }

const ENDPOINT = '/api/studies/[id]/subjects/[subjectId]/consultas'

/** GET — las consultas del participante (id, fecha y estado; nada clínico). */
export async function GET(_req: Request, { params }: Params): Promise<Response> {
  const { id: routeStudyId, subjectId } = await params
  try {
    const access = await validateSubjectAccess(subjectId, routeStudyId, { require: 'clinical.author' })
    const scope = { orgId: access.orgId, studyId: access.study.id, subjectId: access.subject.id }
    const consultas = await db.transaction((tx) => listarConsultas(tx, scope, access.userId))
    return Response.json({ consultas }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    if (err instanceof PhiConfigError) return Response.json({ error: 'phi_encryption_not_configured' }, { status: 503 })
    return handleApiError(err)
  }
}

/**
 * POST — crea una consulta SIMULADA (conversación inventada, sin audio de nadie). No lee el cuerpo:
 * lo único que decide quien llama es el participante de la ruta. Hasta que haya consentimiento y
 * acuerdo de datos para grabar, esta es la única forma de crear una consulta.
 */
export async function POST(req: Request, { params }: Params): Promise<Response> {
  const { id: routeStudyId, subjectId } = await params
  try {
    const access = await validateSubjectAccess(subjectId, routeStudyId, { require: 'clinical.author' })
    const limited = await clinicalRateLimit('evolution_write', { orgId: access.orgId, userId: access.userId, studyId: access.study.id, req, endpoint: ENDPOINT })
    if (limited) return limited

    const scope = { orgId: access.orgId, studyId: access.study.id, subjectId: access.subject.id }
    const ahora = new Date()
    const resultado = await armarConsultaSimulada(ahora, access.userId)
    const { consultaId } = await db.transaction((tx) => crearConsulta(txConsultaStore(tx, scope), { ...scope, actorId: access.userId, now: ahora, resultado }))
    return Response.json({ status: 'created', consultaId }, { status: 201 })
  } catch (err) {
    if (err instanceof PhiConfigError) return Response.json({ error: 'phi_encryption_not_configured' }, { status: 503 })
    return handleApiError(err)
  }
}
