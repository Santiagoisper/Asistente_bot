import type { VisitSheetRow } from './visit-sheet'

/** Lo mínimo de una fila de `subject_visits` que hace falta para calcular el avance. */
export interface VisitRecordLite {
  id: string
  kind: 'completed' | 'voided'
  visitName: string
  occurredOn: string | null
  voidsId: string | null
}

export type VisitState = 'done' | 'skipped' | 'pending'

export interface VisitProgressRow {
  visit: VisitSheetRow
  state: VisitState
  /** Fecha en que se hizo (solo si `done`). */
  occurredOn: string | null
  /** Id del registro vigente (para anularlo). */
  recordId: string | null
  /** La que toca ahora. */
  suggested: boolean
}

export const normalizeVisitName = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()

/** Registros `completed` que ninguna fila `voided` anula. */
export function activeCompletions(records: VisitRecordLite[]): VisitRecordLite[] {
  const voided = new Set(records.filter((r) => r.kind === 'voided' && r.voidsId).map((r) => r.voidsId as string))
  return records.filter((r) => r.kind === 'completed' && !voided.has(r.id))
}

/**
 * Avance de un paciente sobre el cronograma. Reglas:
 * - hecha = tiene un registro vigente; una hecha nunca se vuelve a registrar (`canRegister`).
 * - la sugerida es la primera pendiente DESPUÉS de la última hecha (o la primera si no hay ninguna);
 * - una pendiente anterior a la última hecha queda `skipped` (omitida): se avisa, no se esconde.
 */
export function computeVisitProgress(sheet: VisitSheetRow[], records: VisitRecordLite[]): VisitProgressRow[] {
  const done = new Map(activeCompletions(records).map((r) => [normalizeVisitName(r.visitName), r]))
  let lastDone = -1
  sheet.forEach((visit, index) => {
    if (done.has(normalizeVisitName(visit.name))) lastDone = index
  })
  let suggestedAssigned = false
  return sheet.map((visit, index) => {
    const record = done.get(normalizeVisitName(visit.name))
    if (record) return { visit, state: 'done', occurredOn: record.occurredOn, recordId: record.id, suggested: false }
    if (index < lastDone) return { visit, state: 'skipped', occurredOn: null, recordId: null, suggested: false }
    const suggested = !suggestedAssigned
    suggestedAssigned = true
    return { visit, state: 'pending', occurredOn: null, recordId: null, suggested }
  })
}

/** Una visita ya hecha no se vuelve a registrar; para corregir hay que anular el registro primero. */
export function canRegister(progress: VisitProgressRow[], visitName: string): boolean {
  const row = progress.find((p) => normalizeVisitName(p.visit.name) === normalizeVisitName(visitName))
  return row !== undefined && row.state !== 'done'
}
