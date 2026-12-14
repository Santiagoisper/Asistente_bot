import { getLatestStudySpec, studySpecSchema } from '@ichtys/ingestion'
import { buildVisitSheet, type VisitSheetRow } from './visit-sheet'

/** Cronograma vigente del protocolo: el spec aprobado si existe; si no, el último. Vacío si no hay ninguno. */
export async function loadVisitSchedule(orgId: string, studyId: string): Promise<{ sheet: VisitSheetRow[]; approved: boolean }> {
  const approvedRow = await getLatestStudySpec({ orgId, studyId, approvedOnly: true })
  const row = approvedRow ?? (await getLatestStudySpec({ orgId, studyId }))
  const parsed = row ? studySpecSchema.safeParse(row.spec) : null
  return { sheet: parsed?.success ? buildVisitSheet(parsed.data) : [], approved: approvedRow !== null }
}
