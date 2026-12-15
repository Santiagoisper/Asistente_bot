import type { DelegationTask } from '@ichtys/db'
import type { AgendaItemKind, AgendaOverrideReason } from '@ichtys/db/enums'
import { statusOn } from '../access/delegation-ui'

/**
 * Médico asignado a un turno (migración 0036). Sin importar la base: este archivo viaja al navegador y
 * lo usan igual la pantalla y el servidor, para que los dos decidan lo mismo.
 *
 * Decisión D2 del plan de delegaciones: asignar un turno de visita a alguien sin delegación vigente
 * no se bloquea; se avisa y se pide un motivo de una lista cerrada.
 */

/** Lo mínimo de una delegación que hace falta para decidir. */
export interface DelegationLite {
  userId: string
  tasks: DelegationTask[]
  validFrom: string
  validUntil: string | null
}

export const OVERRIDE_REASON_TEXTS: Record<AgendaOverrideReason, string> = {
  sin_delegacion_cargada: 'La delegación existe pero todavía no está cargada',
  urgencia: 'Urgencia',
  cobertura_temporal: 'Cobertura temporal de otra persona',
}

export const ASSIGNMENT_ERROR_TEXTS = {
  not_a_member: 'Esa persona ya no pertenece a la organización. Elegí otra.',
  needs_override_reason: 'Esa persona no tiene delegación vigente para visitas en este estudio. Elegí el motivo para seguir.',
} as const

/** ¿Tiene `userId` una delegación vigente para visitas el día `day`? */
export function hasVisitDelegation(delegations: DelegationLite[], userId: string, day: string): boolean {
  return delegations.some((delegation) => delegation.userId === userId && delegation.tasks.includes('visitas') && statusOn(day, delegation) === 'current')
}

/** Solo las visitas piden delegación: un llamado o una extracción se asigna a cualquiera del equipo. */
export function needsOverrideReason(kind: AgendaItemKind, delegations: DelegationLite[], userId: string | null | undefined, day: string): boolean {
  if (!userId || kind !== 'visit') return false
  return !hasVisitDelegation(delegations, userId, day)
}

/** Texto de la tarjeta: «Dra. X» con el aviso si se asignó sin delegación. */
export function assigneeLine(name: string | null, reason: AgendaOverrideReason | null): string | null {
  if (name === null) return null
  return reason ? `Médico: ${name} (sin delegación vigente: ${OVERRIDE_REASON_TEXTS[reason].toLowerCase()})` : `Médico: ${name}`
}

/** Tras comprobar que el médico es de la org: valida el motivo o descarta lo que sobra (alta y reasignación). */
export function finalizeAssignmentFields(params: {
  kind: AgendaItemKind
  delegations: DelegationLite[]
  assignedUserId: string | null
  day: string
  overrideReason?: AgendaOverrideReason | null
}): { assignedUserId: string | null; overrideReason: AgendaOverrideReason | null } | { error: 'needs_override_reason' } {
  const assignedUserId = params.assignedUserId
  if (assignedUserId === null) return { assignedUserId: null, overrideReason: null }
  if (needsOverrideReason(params.kind, params.delegations, assignedUserId, params.day)) {
    if (!params.overrideReason) return { error: 'needs_override_reason' }
    return { assignedUserId, overrideReason: params.overrideReason }
  }
  return { assignedUserId, overrideReason: null }
}
