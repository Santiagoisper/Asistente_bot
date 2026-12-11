/**
 * re-embed-plan.ts - parte pura del re-indexado (scripts/re-embed-study.ts), sin base ni proveedor.
 *
 * El re-indexado trabaja por versión de documento, no por estudio entero: la guarda de espacio
 * vectorial (packages/rag/embedding-space-guard.ts) lee UNA huella por versión de documento, la de
 * la última auditoría `embeddings.started`. Por eso el script, al terminar cada versión, deja esa
 * auditoría con la huella actual; sin ella la versión seguiría figurando «sin huella».
 */

export interface ReEmbedChunkRow {
  id: string
  content: string
  organizationId: string
  studyId: string
  documentId: string
  documentVersionId: string
}

export interface ReEmbedUnit {
  organizationId: string
  studyId: string
  documentId: string
  documentVersionId: string
  chunkIds: string[]
  contents: string[]
}

/** Agrupa los fragmentos por versión de documento, conservando el orden de aparición. */
export function groupByDocumentVersion(rows: ReadonlyArray<ReEmbedChunkRow>): ReEmbedUnit[] {
  const units = new Map<string, ReEmbedUnit>()
  for (const row of rows) {
    let unit = units.get(row.documentVersionId)
    if (!unit) {
      unit = {
        organizationId: row.organizationId,
        studyId: row.studyId,
        documentId: row.documentId,
        documentVersionId: row.documentVersionId,
        chunkIds: [],
        contents: [],
      }
      units.set(row.documentVersionId, unit)
    }
    unit.chunkIds.push(row.id)
    unit.contents.push(row.content)
  }
  return [...units.values()]
}

export interface ReEmbedSummary {
  documents: number
  studies: number
  chunks: number
  characters: number
}

/** Cuenta lo que se re-indexaría. Es lo único que imprime el modo de prueba: números, nunca texto. */
export function summarizeReEmbed(units: ReadonlyArray<ReEmbedUnit>): ReEmbedSummary {
  const studies = new Set<string>()
  let chunks = 0
  let characters = 0
  for (const unit of units) {
    studies.add(unit.studyId)
    chunks += unit.chunkIds.length
    for (const content of unit.contents) characters += content.length
  }
  return { documents: units.length, studies: studies.size, chunks, characters }
}

export interface ReEmbedArgs {
  studyId: string | null
  all: boolean
  dryRun: boolean
}

/** `[STUDY_ID | --all] [--dry-run]`. Sin estudio ni `--all` falla: ya no hay estudio por defecto. */
export function parseReEmbedArgs(argv: ReadonlyArray<string>): ReEmbedArgs {
  const flags = argv.filter((a) => a.startsWith('--'))
  const positional = argv.filter((a) => !a.startsWith('--'))
  const unknown = flags.filter((f) => f !== '--all' && f !== '--dry-run')
  if (unknown.length > 0) throw new Error(`Opción desconocida: ${unknown.join(', ')}`)
  const all = flags.includes('--all')
  const dryRun = flags.includes('--dry-run')
  if (all && positional.length > 0) throw new Error('Use --all o un STUDY_ID, no los dos')
  if (positional.length > 1) throw new Error('Se espera un solo STUDY_ID')
  if (!all && positional.length === 0) throw new Error('Falta STUDY_ID o --all')
  return { studyId: positional[0] ?? null, all, dryRun }
}
