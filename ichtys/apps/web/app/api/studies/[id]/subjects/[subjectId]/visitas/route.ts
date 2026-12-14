import { handleApiError, validateSubjectAccess } from '@ichtys/auth'
import { z } from 'zod'
import { clinicalRateLimit } from '../../../../../../../lib/security/clinical-rate-limit'
import { getCurrentAttributes } from '../../../../../../../lib/subjects/subject-attributes-service'
import { buildProcedureFilter, type FilterSubjectAttributes } from '../../../../../../../lib/visitas/procedure-filter'
import { loadVisitSchedule } from '../../../../../../../lib/visitas/schedule'
import { isVisitsTableMissing } from '../../../../../../../lib/visitas/missing-table'
import { VisitError, listSubjectVisits, registerVisit } from '../../../../../../../lib/visitas/visit-store'
import { computeVisitProgress, normalizeVisitName } from '../../../../../../../lib/visitas/visit-progress'

export const runtime = 'nodejs'

type Params = { params: Promise<{ id: string; subjectId: string }> }

const ENDPOINT = '/api/studies/[id]/subjects/[subjectId]/visitas'

const bodySchema = z.object({
  visitName: z.string().trim().min(1).max(120),
  occurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  agendaItemId: z.string().uuid().nullish(),
})

/** Un día es válido si existe en el calendario y no está en el futuro (con un día de margen por la zona horaria). */
export function isAcceptableVisitDay(day: string, now = new Date()): boolean {
  const parsed = new Date(`${day}T00:00:00.000Z`)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) return false
  return parsed.getTime() <= now.getTime() + 24 * 60 * 60 * 1000
}

/**
 * GET — avance del paciente sobre el cronograma del protocolo (qué visita ya hizo, cuál toca) y el historial
 * de registros. Cada fila trae `filter`: los procedimientos clasificados para ESTE paciente (corresponden /
 * a revisar con lo que falta cargar / no corresponden con el motivo). POST — registra una visita como
 * realizada. Una visita ya hecha no se vuelve a registrar: para corregir hay que anularla antes (ver ./anular).
 * Todo queda en el registro de auditoría.
 */
export async function GET(_req: Request, { params }: Params): Promise<Response> {
  const { id: routeStudyId, subjectId } = await params
  try {
    const access = await validateSubjectAccess(subjectId, routeStudyId)
    const limited = await clinicalRateLimit('record_read', { orgId: access.orgId, userId: access.userId, studyId: access.study.id, endpoint: ENDPOINT })
    if (limited) return limited
    const scope = { orgId: access.orgId, studyId: access.study.id, subjectId: access.subject.id }
    const [{ sheet, approved, rulesByName }, history] = await Promise.all([loadVisitSchedule(access.orgId, access.study.id), listSubjectVisits(scope)])
    // Los datos del sujeto se descifran acá, de a uno; si la instalación todavía no tiene la tabla o el
    // cifrado, el avance no se rompe: sin atributos toda regla va a «a revisar» (nunca «no corresponde»).
    let attributes: FilterSubjectAttributes | null = null
    try {
      attributes = await getCurrentAttributes(scope)
    } catch {
      attributes = null
    }
    const progress = computeVisitProgress(sheet, history).map((row) => ({
      ...row,
      filter: buildProcedureFilter(
        { procedures: row.visit.procedures, procedureRules: rulesByName.get(normalizeVisitName(row.visit.name)) },
        attributes,
        // Hecha: la edad a la fecha real de la visita; pendiente: a hoy, que es lo único que hay.
        row.occurredOn ? new Date(`${row.occurredOn}T12:00:00`) : new Date(),
      ),
    }))
    return Response.json({ approved, progress, history }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    if (isVisitsTableMissing(err)) return Response.json({ error: 'visits_not_ready' }, { status: 503 })
    if (err instanceof Error && err.name === 'PhiConfigError') return Response.json({ error: 'phi_encryption_not_configured' }, { status: 503 })
    return handleApiError(err)
  }
}

export async function POST(req: Request, { params }: Params): Promise<Response> {
  const { id: routeStudyId, subjectId } = await params
  try {
    const access = await validateSubjectAccess(subjectId, routeStudyId, { require: 'clinical.author' })
    const limited = await clinicalRateLimit('evolution_write', { orgId: access.orgId, userId: access.userId, studyId: access.study.id, req, endpoint: ENDPOINT })
    if (limited) return limited
    const parsed = bodySchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success || !isAcceptableVisitDay(parsed.data.occurredOn)) return Response.json({ error: 'invalid_body' }, { status: 400 })
    const { sheet } = await loadVisitSchedule(access.orgId, access.study.id)
    const created = await registerVisit({
      scope: { orgId: access.orgId, studyId: access.study.id, subjectId: access.subject.id },
      userId: access.userId,
      schedule: sheet.map((v) => ({ name: v.name, order: v.order })),
      visitName: parsed.data.visitName,
      occurredOn: parsed.data.occurredOn,
      agendaItemId: parsed.data.agendaItemId ?? null,
    })
    return Response.json({ id: created.id }, { status: 201, headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    if (isVisitsTableMissing(err)) return Response.json({ error: 'visits_not_ready' }, { status: 503 })
    if (err instanceof VisitError) {
      const status = err.code === 'already_done' ? 409 : err.code === 'subject_not_found' ? 404 : 422
      return Response.json({ error: err.code }, { status })
    }
    return handleApiError(err)
  }
}
