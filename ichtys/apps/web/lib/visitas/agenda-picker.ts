import { normalizeVisitName } from './visit-progress'

/** Lo que la agenda necesita de cada visita del cronograma para ofrecerla al agendar. */
export interface PickerVisit {
  name: string
  state: 'done' | 'skipped' | 'pending'
  occurredOn: string | null
  suggested: boolean
}

/** La visita que toca, para pre-llenar el turno. `null` si no hay (todo hecho o sin cronograma). */
export function suggestedVisitName(visits: PickerVisit[]): string | null {
  return visits.find((v) => v.suggested)?.name ?? null
}

/** El título escrito coincide con una visita ya hecha: se avisa y se pide elegir otra (no se repite). */
export function repeatedVisit(visits: PickerVisit[], title: string): PickerVisit | null {
  const wanted = normalizeVisitName(title)
  if (!wanted) return null
  return visits.find((v) => v.state === 'done' && normalizeVisitName(v.name) === wanted) ?? null
}

/** Lee la respuesta de GET .../visitas sin fiarse de su forma; cualquier otra cosa da lista vacía. */
export function pickerVisitsFrom(body: unknown): PickerVisit[] {
  const progress = (body as { progress?: unknown } | null)?.progress
  if (!Array.isArray(progress)) return []
  const out: PickerVisit[] = []
  for (const row of progress) {
    const r = row as { visit?: { name?: unknown }; state?: unknown; occurredOn?: unknown; suggested?: unknown }
    if (typeof r?.visit?.name !== 'string' || (r.state !== 'done' && r.state !== 'skipped' && r.state !== 'pending')) continue
    out.push({ name: r.visit.name, state: r.state, occurredOn: typeof r.occurredOn === 'string' ? r.occurredOn : null, suggested: r.suggested === true })
  }
  return out
}
