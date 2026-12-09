import { handleApiError, validateSubjectAccess } from '@ichtys/auth'
import { db } from '@ichtys/db'
import { JsonBodyTooLargeError, readJsonBody } from '../../../../../../../../../lib/api/body-limit'
import { parseRouteUuid } from '../../../../../../../../../lib/api/route-uuid'
import { guardarRevision } from '../../../../../../../../../lib/consulta/guardado'
import { txConsultaStore } from '../../../../../../../../../lib/consulta/guardado-store'
import { guardarRevisionInput } from '../../../../../../../../../lib/consulta/schemas'
import { clinicalRateLimit } from '../../../../../../../../../lib/security/clinical-rate-limit'
import { PhiConfigError } from '../../../../../../../../../lib/subjects/phi-fields'

export const runtime = 'nodejs'

type Params = { params: Promise<{ id: string; subjectId: string; consultaId: string }> }

const ENDPOINT = '/api/studies/[id]/subjects/[subjectId]/consultas/[consultaId]/revisiones'

/** POST — guarda una edición de la nota como revisión nueva. Solo agrega; no pisa nada. */
export async function POST(req: Request, { params }: Params): Promise<Response> {
  const { id: routeStudyId, subjectId, consultaId: rawConsultaId } = await params
  const consultaId = parseRouteUuid(rawConsultaId)
  try {
    // Quién puede: la misma capacidad que escribir una evolución (`clinical.author`). Es una
    // decisión de producto que Santiago tiene que confirmar (docs/decisions/consulta-guardado.md).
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
    const parsed = guardarRevisionInput.safeParse(body)
    if (!parsed.success) return new Response('Bad Request', { status: 400 })

    // Quién y cuándo los pone el servidor: ni el cuerpo ni la ruta los deciden.
    const scope = { orgId: access.orgId, studyId: access.study.id, subjectId: access.subject.id }
    const result = await db.transaction((tx) => guardarRevision(txConsultaStore(tx, scope), { ...scope, consultaId, actorId: access.userId, now: new Date(), ...{ baseHash: parsed.data.baseHash, frases: parsed.data.frases } }))
    if (result.status === 'not_found') return new Response('Not Found', { status: 404 })
    if (result.status === 'stale') return Response.json({ error: 'stale' }, { status: 409 })
    if (result.status === 'already_approved') return Response.json({ error: 'already_approved' }, { status: 409 })
    if (result.status === 'corrupt') return Response.json({ error: 'corrupt' }, { status: 500 })
    return Response.json({ status: 'saved', numero: result.numero, hash: result.hash })
  } catch (err) {
    if (err instanceof PhiConfigError) return Response.json({ error: 'phi_encryption_not_configured' }, { status: 503 })
    return handleApiError(err)
  }
}
