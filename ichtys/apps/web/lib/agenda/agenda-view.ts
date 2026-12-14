import type { AgendaItemKind, AgendaItemStatus, AgendaOverrideReason } from '@ichtys/db/enums'
import type { AgendaEntry } from './agenda-service'
import { ASSIGNMENT_ERROR_TEXTS } from './assignment'
import { dayKeyInZone, timeInZone } from './agenda-time'

/** Turno listo para mostrar: sin fechas crudas, con la hora del sitio. */
export interface AgendaCard {
  id: string
  studyId: string
  studyLabel: string
  subjectCode: string | null
  title: string
  kind: AgendaItemKind
  day: string
  time: string
  durationMinutes: number
  status: AgendaItemStatus
  notes: string | null
  assignedUserId: string | null
  assignedOverrideReason: AgendaOverrideReason | null
}

export function toAgendaCard(entry: AgendaEntry, timeZone: string): AgendaCard {
  return {
    id: entry.id,
    studyId: entry.studyId,
    studyLabel: entry.studyLabel,
    subjectCode: entry.subjectCode,
    title: entry.title,
    kind: entry.kind,
    day: dayKeyInZone(entry.startsAt, timeZone),
    time: timeInZone(entry.startsAt, timeZone),
    durationMinutes: entry.durationMinutes,
    status: entry.status,
    notes: entry.notes,
    assignedUserId: entry.assignedUserId,
    assignedOverrideReason: entry.assignedOverrideReason,
  }
}

/** Cuántos turnos vigentes (no cancelados) hay por día. */
export function countByDay(cards: AgendaCard[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const card of cards) if (card.status !== 'cancelled') counts[card.day] = (counts[card.day] ?? 0) + 1
  return counts
}

/** Resumen de un día: "3 turnos · 1 hecho · 2 pendientes". */
export function daySummary(cards: AgendaCard[]): string {
  const live = cards.filter((card) => card.status !== 'cancelled')
  if (live.length === 0) {
    // Antes decía «Sin turnos» con turnos cancelados listados debajo (recorrido 19/11, R-10).
    const cancelled = cards.length
    return cancelled === 0 ? 'Sin turnos' : `Sin turnos vigentes · ${cancelled} ${cancelled === 1 ? 'cancelado' : 'cancelados'}`
  }
  const done = live.filter((card) => card.status === 'done').length
  const missed = live.filter((card) => card.status === 'no_show').length
  const pending = live.length - done - missed
  return [
    `${live.length} ${live.length === 1 ? 'turno' : 'turnos'}`,
    done > 0 ? `${done} ${done === 1 ? 'hecho' : 'hechos'}` : null,
    pending > 0 ? `${pending} ${pending === 1 ? 'pendiente' : 'pendientes'}` : null,
    missed > 0 ? `${missed} ${missed === 1 ? 'ausente' : 'ausentes'}` : null,
  ]
    .filter((part): part is string => part !== null)
    .join(' · ')
}

/** Mensaje para una respuesta fallida al guardar un turno. */
export function agendaError(status: number, code: unknown): string {
  if (code === 'subject_mismatch') return 'Ese sujeto no pertenece al estudio elegido.'
  if (code === 'not_a_member' || code === 'needs_override_reason') return ASSIGNMENT_ERROR_TEXTS[code]
  if (status === 400) return 'Revisá el nombre del turno, el día y la hora.'
  if (status === 401 || status === 403) return 'Tu rol no puede agendar turnos en este estudio.'
  if (status === 404) return 'Ese turno ya no existe. Recargá la página.'
  if (status === 429) return 'Hiciste muchos cambios seguidos. Esperá un minuto y probá de nuevo.'
  if (status === 503) return 'El cifrado de datos clínicos no está configurado. Avisá a quien administra el sistema.'
  return 'No se pudo guardar el turno. Probá de nuevo.'
}

export type SubjectLoad = 'idle' | 'loading' | 'ready' | 'failed'

/**
 * Opciones de sujeto a partir de la respuesta del servidor, o null si la lista
 * no se pudo cargar. Una lista vacía es un estudio sin sujetos, no un error:
 * quien arma el turno tiene que poder distinguir las dos cosas.
 */
export function subjectOptions(ok: boolean, payload: unknown): Array<{ id: string; label: string }> | null {
  if (!ok || !Array.isArray(payload)) return null
  const options: Array<{ id: string; label: string }> = []
  for (const item of payload) {
    if (typeof item !== 'object' || item === null) return null
    const { id, subjectCode } = item as { id?: unknown; subjectCode?: unknown }
    if (typeof id !== 'string' || typeof subjectCode !== 'string') return null
    options.push({ id, label: subjectCode })
  }
  return options.sort((a, b) => a.label.localeCompare(b.label))
}

export function subjectPlaceholder(state: SubjectLoad): string {
  if (state === 'loading') return 'Cargando sujetos…'
  if (state === 'failed') return 'Sin sujeto — la lista no se pudo cargar'
  return 'Sin sujeto (monitoreo, tarea del sitio)'
}
