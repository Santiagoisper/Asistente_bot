import { getLatestStudySpec, studySpecSchema, type StudyVisit } from '@ichtys/ingestion'
import { normalizeVisitName } from './visit-progress'
import { buildVisitSheet, type VisitSheetRow } from './visit-sheet'

/**
 * Cronograma vigente del protocolo: el spec aprobado si existe; si no, el último. Vacío si no hay ninguno.
 * `rulesByName` lleva las reglas estructuradas por procedimiento de cada visita (parte B2), con el nombre
 * normalizado de la visita como clave — igual que las compara el avance. Nunca sale del servidor crudo: lo
 * consume `buildProcedureFilter` para clasificar por paciente.
 */
export async function loadVisitSchedule(
  orgId: string,
  studyId: string,
): Promise<{ sheet: VisitSheetRow[]; approved: boolean; rulesByName: Map<string, StudyVisit['procedureRules']> }> {
  const approvedRow = await getLatestStudySpec({ orgId, studyId, approvedOnly: true })
  const row = approvedRow ?? (await getLatestStudySpec({ orgId, studyId }))
  const parsed = row ? studySpecSchema.safeParse(row.spec) : null
  const visits = parsed?.success ? parsed.data.visits : []
  return {
    sheet: parsed?.success ? buildVisitSheet(parsed.data) : [],
    approved: approvedRow !== null,
    rulesByName: new Map(
      visits
        .filter((visit) => visit.procedureRules && visit.procedureRules.length > 0)
        .map((visit) => [normalizeVisitName(visit.name), visit.procedureRules]),
    ),
  }
}
