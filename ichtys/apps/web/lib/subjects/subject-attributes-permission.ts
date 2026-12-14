import { hasVisitDelegation, type DelegationLite } from '../agenda/assignment'

/**
 * Quién carga sexo, nacimiento y rama del sujeto (decisión D-P1 del 14/12/2026): quien tiene acceso al estudio y
 * delegación vigente para «visitas». Si el estudio todavía no tiene ninguna delegación cargada, la administración
 * de accesos. Orienta y deja constancia: el dato lo corrige una fila nueva, nunca se borra.
 */
export function canRecordSubjectAttributes(params: { delegations: DelegationLite[]; userId: string; today: string; canManageAccess: boolean }): boolean {
  if (params.delegations.length === 0) return params.canManageAccess
  return hasVisitDelegation(params.delegations, params.userId, params.today)
}
