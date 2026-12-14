import { and, asc, db, eq, studies, studyDelegations } from '@ichtys/db'
import type { DelegationOrigin, DelegationRole, DelegationTask } from '@ichtys/db'
import type { DbTransaction } from '../audit/audited-write'
import type { CreateDelegationInput } from './delegation-schema'
import { statusOn, type DelegationStatus } from './delegation-ui'

/**
 * Delegaciones del equipo del estudio (tabla de solo agregar, migración 0035). Toda consulta y toda
 * escritura llevan la organización y el estudio. Revocar es agregar una fila `revoked` que apunta a la
 * original; la original no se toca. Las escrituras reciben la transacción de `auditedWrite` (R3).
 */

export type DelegationServiceErrorCode = 'study_not_found' | 'not_found' | 'already_revoked'

export class DelegationServiceError extends Error {
  constructor(readonly code: DelegationServiceErrorCode) {
    super(`delegaciones: ${code}`)
    this.name = 'DelegationServiceError'
  }
}

export interface DelegationScope {
  orgId: string
  studyId: string
}

export interface DelegationView {
  id: string
  userId: string
  studyRole: DelegationRole
  tasks: DelegationTask[]
  validFrom: string
  validUntil: string | null
  origin: DelegationOrigin
  recordedBy: string
  recordedAt: string
  status: DelegationStatus
}

/** Las delegaciones otorgadas y no dadas de baja, con su estado frente a `today` (día en la zona del centro). */
export async function listDelegations(scope: DelegationScope, today: string): Promise<DelegationView[]> {
  const rows = await db
    .select()
    .from(studyDelegations)
    .where(and(eq(studyDelegations.organizationId, scope.orgId), eq(studyDelegations.studyId, scope.studyId)))
    .orderBy(asc(studyDelegations.recordedAt))
  const revoked = new Set(rows.flatMap((row) => (row.kind === 'revoked' && row.revokesId ? [row.revokesId] : [])))
  return rows.flatMap((row) => {
    if (row.kind !== 'granted' || revoked.has(row.id)) return []
    if (!row.studyRole || !row.tasks || !row.validFrom || !row.origin) return []
    return [
      {
        id: row.id,
        userId: row.userId,
        studyRole: row.studyRole,
        tasks: row.tasks,
        validFrom: row.validFrom,
        validUntil: row.validUntil,
        origin: row.origin,
        recordedBy: row.recordedBy,
        recordedAt: row.recordedAt.toISOString(),
        status: statusOn(today, row),
      },
    ]
  })
}

async function assertStudyInOrg(tx: DbTransaction, scope: DelegationScope): Promise<void> {
  const [study] = await tx
    .select({ id: studies.id })
    .from(studies)
    .where(and(eq(studies.id, scope.studyId), eq(studies.organizationId, scope.orgId)))
  if (!study) throw new DelegationServiceError('study_not_found')
}

export async function grantDelegation(
  tx: DbTransaction,
  params: { scope: DelegationScope; actorId: string; input: CreateDelegationInput },
): Promise<{ id: string }> {
  await assertStudyInOrg(tx, params.scope)
  const [row] = await tx
    .insert(studyDelegations)
    .values({
      organizationId: params.scope.orgId,
      studyId: params.scope.studyId,
      kind: 'granted',
      userId: params.input.userId,
      studyRole: params.input.studyRole,
      tasks: params.input.tasks,
      validFrom: params.input.validFrom,
      validUntil: params.input.validUntil,
      origin: params.input.origin,
      recordedBy: params.actorId,
    })
    .returning({ id: studyDelegations.id })
  return { id: row!.id }
}

/** Da de baja una delegación otorgada: agrega la fila `revoked`. Bloquea la original para que dos bajas a la vez no choquen. */
export async function revokeDelegation(
  tx: DbTransaction,
  params: { scope: DelegationScope; actorId: string; delegationId: string },
): Promise<{ id: string; userId: string }> {
  const [target] = await tx
    .select({ id: studyDelegations.id, userId: studyDelegations.userId })
    .from(studyDelegations)
    .where(
      and(
        eq(studyDelegations.id, params.delegationId),
        eq(studyDelegations.organizationId, params.scope.orgId),
        eq(studyDelegations.studyId, params.scope.studyId),
        eq(studyDelegations.kind, 'granted'),
      ),
    )
    .for('update')
  if (!target) throw new DelegationServiceError('not_found')

  const [already] = await tx
    .select({ id: studyDelegations.id })
    .from(studyDelegations)
    .where(
      and(
        eq(studyDelegations.revokesId, target.id),
        eq(studyDelegations.organizationId, params.scope.orgId),
        eq(studyDelegations.studyId, params.scope.studyId),
      ),
    )
  if (already) throw new DelegationServiceError('already_revoked')

  const [row] = await tx
    .insert(studyDelegations)
    .values({
      organizationId: params.scope.orgId,
      studyId: params.scope.studyId,
      kind: 'revoked',
      userId: target.userId,
      revokesId: target.id,
      recordedBy: params.actorId,
    })
    .returning({ id: studyDelegations.id })
  return { id: row!.id, userId: target.userId }
}
