import { and, asc, db, eq, subjectVisits, subjects } from '@ichtys/db'
import type { DbTransaction } from '../audit/audited-write'
import { insertAuditLog } from '../audit/audited-write'
import { decryptClinicalContent, encryptClinicalContent } from '../subjects/phi-fields'
import { activeCompletions, normalizeVisitName, type VisitRecordLite } from './visit-progress'

/**
 * Registro de visitas del paciente (tabla de solo agregar, migración 0034). Toda consulta y toda
 * escritura llevan organización, estudio y sujeto. Las escrituras corren en UNA transacción que
 * primero bloquea la fila del sujeto: así dos pedidos a la vez no pueden registrar la misma visita
 * dos veces (el segundo espera y ve el registro del primero).
 */

export type VisitErrorCode = 'subject_not_found' | 'visit_not_in_schedule' | 'already_done' | 'record_not_found' | 'already_voided'

export class VisitError extends Error {
  constructor(readonly code: VisitErrorCode) {
    super(`visitas: ${code}`)
    this.name = 'VisitError'
  }
}

export interface VisitScope {
  orgId: string
  studyId: string
  subjectId: string
}

export interface VisitRow extends VisitRecordLite {
  visitOrder: number | null
  recordedBy: string
  recordedAt: string
  /** Solo en `voided`, descifrado. */
  reason: string | null
}

const scopeFilter = (scope: VisitScope) =>
  and(
    eq(subjectVisits.organizationId, scope.orgId),
    eq(subjectVisits.studyId, scope.studyId),
    eq(subjectVisits.subjectId, scope.subjectId),
  )

export async function listSubjectVisits(scope: VisitScope): Promise<VisitRow[]> {
  const rows = await db.select().from(subjectVisits).where(scopeFilter(scope)).orderBy(asc(subjectVisits.recordedAt))
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    visitName: row.visitName,
    visitOrder: row.visitOrder,
    occurredOn: row.occurredOn,
    voidsId: row.voidsId,
    recordedBy: row.recordedBy,
    recordedAt: row.recordedAt.toISOString(),
    reason: row.reasonEncrypted ? decryptClinicalContent(row.reasonEncrypted) : null,
  }))
}

async function lockSubject(tx: DbTransaction, scope: VisitScope): Promise<void> {
  const [locked] = await tx
    .select({ id: subjects.id })
    .from(subjects)
    .where(and(eq(subjects.id, scope.subjectId), eq(subjects.organizationId, scope.orgId), eq(subjects.studyId, scope.studyId)))
    .for('update')
  if (!locked) throw new VisitError('subject_not_found')
}

async function recordsOf(tx: DbTransaction, scope: VisitScope) {
  return tx.select().from(subjectVisits).where(scopeFilter(scope))
}

export async function registerVisit(params: {
  scope: VisitScope
  userId: string
  /** Nombres de visita del cronograma vigente: solo se puede registrar una que figure ahí. */
  schedule: { name: string; order: number }[]
  visitName: string
  occurredOn: string
  agendaItemId?: string | null
}): Promise<{ id: string }> {
  const wanted = normalizeVisitName(params.visitName)
  const inSchedule = params.schedule.find((v) => normalizeVisitName(v.name) === wanted)
  if (!inSchedule) throw new VisitError('visit_not_in_schedule')
  return db.transaction(async (tx) => {
    await lockSubject(tx, params.scope)
    const existing = await recordsOf(tx, params.scope)
    const done = activeCompletions(existing.map((r) => ({ id: r.id, kind: r.kind, visitName: r.visitName, occurredOn: r.occurredOn, voidsId: r.voidsId })))
    if (done.some((r) => normalizeVisitName(r.visitName) === wanted)) throw new VisitError('already_done')
    const [row] = await tx
      .insert(subjectVisits)
      .values({
        organizationId: params.scope.orgId,
        studyId: params.scope.studyId,
        subjectId: params.scope.subjectId,
        kind: 'completed',
        visitName: inSchedule.name,
        visitOrder: inSchedule.order,
        occurredOn: params.occurredOn,
        agendaItemId: params.agendaItemId ?? null,
        recordedBy: params.userId,
      })
      .returning({ id: subjectVisits.id })
    await insertAuditLog(tx, {
      action: 'subject_visit.recorded',
      orgId: params.scope.orgId,
      studyId: params.scope.studyId,
      userId: params.userId,
      resourceType: 'subject_visits',
      resourceId: row!.id,
      // Sin contenido clínico: qué visita del cronograma y qué día.
      metadata: { subjectId: params.scope.subjectId, visitName: inSchedule.name, occurredOn: params.occurredOn },
    })
    return { id: row!.id }
  })
}

export async function voidVisit(params: { scope: VisitScope; userId: string; recordId: string; reason: string }): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    await lockSubject(tx, params.scope)
    const existing = await recordsOf(tx, params.scope)
    const target = existing.find((r) => r.id === params.recordId && r.kind === 'completed')
    if (!target) throw new VisitError('record_not_found')
    if (existing.some((r) => r.voidsId === target.id)) throw new VisitError('already_voided')
    const [row] = await tx
      .insert(subjectVisits)
      .values({
        organizationId: params.scope.orgId,
        studyId: params.scope.studyId,
        subjectId: params.scope.subjectId,
        kind: 'voided',
        visitName: target.visitName,
        visitOrder: target.visitOrder,
        voidsId: target.id,
        reasonEncrypted: encryptClinicalContent(params.reason),
        recordedBy: params.userId,
      })
      .returning({ id: subjectVisits.id })
    await insertAuditLog(tx, {
      action: 'subject_visit.voided',
      orgId: params.scope.orgId,
      studyId: params.scope.studyId,
      userId: params.userId,
      resourceType: 'subject_visits',
      resourceId: row!.id,
      // El motivo es texto libre: no va al registro de auditoría, solo su existencia.
      metadata: { subjectId: params.scope.subjectId, visitName: target.visitName, voidsId: target.id },
    })
    return { id: row!.id }
  })
}
