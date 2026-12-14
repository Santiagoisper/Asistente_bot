import type { DelegationOrigin, DelegationRole, DelegationTask } from '@ichtys/db'

/**
 * Textos y ayudas de las delegaciones que lee la pantalla. Sin importar la base: este archivo viaja al navegador.
 */

/** Textos que lee la persona (L6): una sola fuente para la pantalla y las pruebas. */
export const ROLE_TEXTS: Record<DelegationRole, string> = {
  pi: 'Investigador/a principal',
  sub_i: 'Sub-investigador/a',
  coordinacion: 'Coordinación',
  otro: 'Otro rol',
}

export const TASK_TEXTS: Record<DelegationTask, string> = {
  visitas: 'Visitas',
  consentimiento: 'Consentimiento',
  evolucion: 'Evolución',
  medicacion: 'Medicación',
  extracciones: 'Extracciones',
  otras: 'Otras tareas',
}

export const ORIGIN_TEXTS: Record<DelegationOrigin, string> = {
  alphi: 'Cargada en Alphi',
  espejo_crf: 'Espejo del CRF',
}

export const DELEGATION_ERROR_TEXTS = {
  invalid_input: 'Revisá los datos: falta la persona, el rol, alguna tarea o la fecha de inicio.',
  not_a_member: 'Esa persona ya no pertenece a la organización; recargá la lista.',
  self_delegation: 'No podés cargarte una delegación a vos: la carga otra persona que administre accesos.',
  study_not_found: 'Ese estudio ya no existe; recargá la página.',
  not_found: 'Esa delegación ya no existe; recargá la lista.',
  already_revoked: 'Esa delegación ya estaba dada de baja.',
} as const
export type DelegationErrorCode = keyof typeof DELEGATION_ERROR_TEXTS

export const STATUS_TEXTS = { current: 'Vigente', upcoming: 'Todavía no empezó', expired: 'Vencida' } as const
export type DelegationStatus = keyof typeof STATUS_TEXTS

/** «2026-12-14» → «14/12/2026», sin pasar por la zona horaria del navegador. */
export function formatDayKey(dayKey: string): string {
  const [year, month, dayOfMonth] = dayKey.split('-')
  return `${dayOfMonth}/${month}/${year}`
}

/** Estado de una delegación no dada de baja, frente al día de hoy en la zona del centro. */
export function statusOn(today: string, row: { validFrom: string | null; validUntil: string | null }): DelegationStatus {
  if (row.validFrom !== null && today < row.validFrom) return 'upcoming'
  if (row.validUntil !== null && today > row.validUntil) return 'expired'
  return 'current'
}
