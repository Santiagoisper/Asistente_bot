import type { StudySpec } from '@ichtys/ingestion'
import { conditionFor } from './procedure-conditions'
import { formatVisitWindow } from '@ichtys/ingestion/visit-window-format'

/**
 * Una visita del cronograma (SoA) lista para mostrar. Fase 1 de Visitas: solo lo que el extractor guarda
 * hoy. No hay condiciones por rama ni por población, así que `procedures` es la lista completa de la visita,
 * sin filtrar. La interfaz lo avisa; no se esconde ningún procedimiento.
 */
export interface VisitSheetRow {
  order: number
  name: string
  label: string | null
  /** Día nominal del estudio (puede ser negativo en selección). */
  day: number | null
  /** «±3 d», «−2/+5 d» o «—» si el protocolo no trae ventana. */
  window: string
  procedures: string[]
  /** La condición escrita para cada procedimiento, en el mismo orden (null si no tiene). */
  conditions: (string | null)[]
  sourcePages: number[]
  /** El extractor dudó de esta visita: se pide revisarla contra el protocolo. */
  needsReview: boolean
}

export function buildVisitSheet(spec: Pick<StudySpec, 'visits'>): VisitSheetRow[] {
  return spec.visits.map((visit, index) => ({
    order: index + 1,
    name: visit.name,
    label: visit.label,
    day: visit.day,
    window: formatVisitWindow(visit),
    procedures: visit.procedures,
    conditions: conditionFor(visit),
    sourcePages: [...new Set(visit.sourcePages)].sort((a, b) => a - b),
    needsReview: visit.confidence === 'low',
  }))
}

/** «p. 12», «pp. 12, 14». Vacío si no hay páginas. */
export function sourcePagesLabel(pages: number[]): string {
  if (pages.length === 0) return ''
  return pages.length === 1 ? `p. ${pages[0]}` : `pp. ${pages.join(', ')}`
}
