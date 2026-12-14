import { handleApiError, validateSubjectAccess } from '@ichtys/auth'
import { getLatestStudySpec, studySpecSchema } from '@ichtys/ingestion'
import { dayKeyInZone } from '../../../../../../../lib/agenda/agenda-time'
import { canManageOrgAccess } from '../../../../../../../lib/access/permissions'
import { listDelegations } from '../../../../../../../lib/access/delegation-service'
import { JsonBodyTooLargeError, readJsonBody } from '../../../../../../../lib/api/body-limit'
import { auditedWrite } from '../../../../../../../lib/audit/audited-write'
import { isVisitsTableMissing as isTableMissing } from '../../../../../../../lib/visitas/missing-table'
import { loadOrgTimeZone } from '../../../../../../../lib/os/org-settings'
import { clinicalRateLimit } from '../../../../../../../lib/security/clinical-rate-limit'
import { canRecordSubjectAttributes } from '../../../../../../../lib/subjects/subject-attributes-permission'
import { recordSubjectAttributesSchema } from '../../../../../../../lib/subjects/subject-attributes-schema'
import { AttributeServiceError, getCurrentAttributes, recordAttributes } from '../../../../../../../lib/subjects/subject-attributes-service'
import { isAcceptableBirthMonth, monthOf } from '../../../../../../../lib/subjects/subject-attributes-ui'

export const runtime = 'nodejs'

type Params = { params: Promise<{ id: string; subjectId: string }> }

const ENDPOINT = '/api/studies/[id]/subjects/[subjectId]/attributes'

/**
 * Datos del sujeto para filtrar procedimientos (docs/decisions/datos-paciente-filtro-procedimientos.md):
 * sexo y mes/año de nacimiento, cargados por una persona. GET — lo vigente y si quien llama puede cargarlo.
 * POST — carga o corrige (agrega una fila nueva; nada se edita ni se borra). El registro de auditoría lleva
 * qué campos cambiaron, nunca el valor.
 */

async function loadPermission(access: { orgId: string; userId: string; study: { id: string }; access: Parameters<typeof canManageOrgAccess>[0] }, today: string) {
  const delegations = await listDelegations({ orgId: access.orgId, studyId: access.study.id }, today)
  return canRecordSubjectAttributes({ delegations, userId: access.userId, today, canManageAccess: canManageOrgAccess(access.access) })
}

/**
 * Ramas de procedimientos del protocolo APROBADO (D-P3): la lista cerrada de la que se puede cargar la rama
 * del sujeto. `null` si no hay spec aprobado o no declara ramas — en ese caso la rama no se puede cargar.
 */
async function approvedArms(orgId: string, studyId: string): Promise<string[] | null> {
  const row = await getLatestStudySpec({ orgId, studyId, approvedOnly: true })
  const parsed = row ? studySpecSchema.safeParse(row.spec) : null
  const arms = parsed?.success ? parsed.data.arms : undefined
  return arms && arms.length > 0 ? arms : null
}

export async function GET(_req: Request, { params }: Params): Promise<Response> {
  const { id: routeStudyId, subjectId } = await params
  try {
    const access = await validateSubjectAccess(subjectId, routeStudyId)
    const limited = await clinicalRateLimit('record_read', { orgId: access.orgId, userId: access.userId, studyId: access.study.id, endpoint: ENDPOINT })
    if (limited) return limited
    const today = dayKeyInZone(new Date(), await loadOrgTimeZone(access.orgId))
    const [attributes, canEdit, armOptions] = await Promise.all([
      getCurrentAttributes({ orgId: access.orgId, studyId: access.study.id, subjectId: access.subject.id }),
      loadPermission(access, today),
      approvedArms(access.orgId, access.study.id).catch(() => null),
    ])
    return Response.json(
      {
        attributes: attributes && { sex: attributes.sex, birth: attributes.birth, arm: attributes.arm, recordedAt: attributes.recordedAt },
        canEdit,
        armOptions: armOptions ?? [],
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    if (isTableMissing(err)) return Response.json({ error: 'attributes_not_ready' }, { status: 503 })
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

    let raw: unknown
    try {
      raw = await readJsonBody(req)
    } catch (err) {
      if (err instanceof JsonBodyTooLargeError) return new Response('Payload Too Large', { status: 413 })
      return Response.json({ error: 'invalid_input' }, { status: 400 })
    }
    const parsed = recordSubjectAttributesSchema.safeParse(raw)
    const today = dayKeyInZone(new Date(), await loadOrgTimeZone(access.orgId))
    if (!parsed.success || (parsed.data.birth !== undefined && !isAcceptableBirthMonth(parsed.data.birth, monthOf(today)))) {
      return Response.json({ error: 'invalid_input' }, { status: 400 })
    }
    // La rama solo se carga contra el spec aprobado: es la lista cerrada del protocolo (D-P3). Sin spec
    // aprobado o sin ramas declaradas, el rechazo dice la causa — no un 400 genérico.
    if (parsed.data.arm !== undefined && parsed.data.arm !== null) {
      const arms = await approvedArms(access.orgId, access.study.id)
      if (arms === null) return Response.json({ error: 'arms_not_available' }, { status: 400 })
      if (!arms.includes(parsed.data.arm)) return Response.json({ error: 'arm_not_declared' }, { status: 400 })
    }
    if (!(await loadPermission(access, today))) return Response.json({ error: 'not_allowed' }, { status: 403 })

    const input = parsed.data
    const scope = { orgId: access.orgId, studyId: access.study.id, subjectId: access.subject.id }
    const created = await auditedWrite(
      (tx) => recordAttributes(tx, { scope, actorId: access.userId, input }),
      (outcome) => ({
        action: 'subject_attributes.recorded',
        orgId: access.orgId,
        studyId: access.study.id,
        userId: access.userId,
        resourceType: 'subject_attributes',
        resourceId: outcome.id,
        // Solo qué campos cambiaron: nunca el valor (R3, R5).
        metadata: { subjectId: access.subject.id, fields: outcome.changed },
      }),
    )
    return Response.json({ id: created.id }, { status: 201, headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    if (err instanceof AttributeServiceError) return Response.json({ error: err.code }, { status: err.code === 'no_change' ? 409 : 404 })
    if (isTableMissing(err)) return Response.json({ error: 'attributes_not_ready' }, { status: 503 })
    if (err instanceof Error && err.name === 'PhiConfigError') return Response.json({ error: 'phi_encryption_not_configured' }, { status: 503 })
    return handleApiError(err)
  }
}
