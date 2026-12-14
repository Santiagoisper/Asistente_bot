import { and, db, desc, eq, subjectAttributes, subjects } from '@ichtys/db'
import type { DbTransaction } from '../audit/audited-write'
import { decryptClinicalContent, encryptClinicalContent } from './phi-fields'
import { SEX_VALUES, type SubjectSex } from './subject-attributes-ui'
import type { RecordSubjectAttributesInput } from './subject-attributes-schema'

/**
 * Datos del sujeto (tabla de solo agregar, migración 0037). Toda consulta y toda escritura llevan organización,
 * estudio y sujeto. Cada dato se cifra por separado y se descifra acá, en el servidor, de a un sujeto por vez:
 * no hay consultas por sexo ni por edad en SQL. Una corrección es una fila nueva con los tres datos.
 */

export type AttributeServiceErrorCode = 'subject_not_found' | 'no_change'

export class AttributeServiceError extends Error {
  constructor(readonly code: AttributeServiceErrorCode) {
    super(`datos del sujeto: ${code}`)
    this.name = 'AttributeServiceError'
  }
}

export interface AttributeScope {
  orgId: string
  studyId: string
  subjectId: string
}

/** Lo vigente: `null` en un dato = no cargado (nunca «no»). */
export interface SubjectAttributesView {
  sex: SubjectSex | null
  birth: string | null
  arm: string | null
  recordedBy: string
  recordedAt: string
}

export type ChangedAttribute = 'sex' | 'birth' | 'arm'

const scopeFilter = (scope: AttributeScope) =>
  and(eq(subjectAttributes.organizationId, scope.orgId), eq(subjectAttributes.studyId, scope.studyId), eq(subjectAttributes.subjectId, scope.subjectId))

function decodeRow(row: typeof subjectAttributes.$inferSelect): SubjectAttributesView {
  const sexRaw = row.sexEncrypted ? decryptClinicalContent(row.sexEncrypted) : null
  const sex = sexRaw !== null && (SEX_VALUES as readonly string[]).includes(sexRaw) ? (sexRaw as SubjectSex) : null
  const birthRaw = row.birthMonthEncrypted ? decryptClinicalContent(row.birthMonthEncrypted) : null
  return {
    sex,
    birth: birthRaw !== null && /^\d{4}-\d{2}$/.test(birthRaw) ? birthRaw : null,
    arm: row.armEncrypted ? decryptClinicalContent(row.armEncrypted) : null,
    recordedBy: row.recordedBy,
    recordedAt: row.recordedAt.toISOString(),
  }
}

/** La fila vigente del sujeto (la última), descifrada; `null` si nunca se cargó nada. */
export async function getCurrentAttributes(scope: AttributeScope): Promise<SubjectAttributesView | null> {
  const [row] = await db.select().from(subjectAttributes).where(scopeFilter(scope)).orderBy(desc(subjectAttributes.recordedAt)).limit(1)
  return row ? decodeRow(row) : null
}

/**
 * Agrega una fila con lo nuevo y lo que ya estaba. Bloquea la fila del sujeto: dos cargas a la vez no se pisan
 * (la segunda espera y parte de lo que dejó la primera). Si no cambia nada, no agrega nada.
 */
export async function recordAttributes(
  tx: DbTransaction,
  params: { scope: AttributeScope; actorId: string; input: RecordSubjectAttributesInput },
): Promise<{ id: string; changed: ChangedAttribute[] }> {
  const { scope, actorId, input } = params
  const [subject] = await tx
    .select({ id: subjects.id })
    .from(subjects)
    .where(and(eq(subjects.id, scope.subjectId), eq(subjects.organizationId, scope.orgId), eq(subjects.studyId, scope.studyId)))
    .for('update')
  if (!subject) throw new AttributeServiceError('subject_not_found')

  const [latest] = await tx.select().from(subjectAttributes).where(scopeFilter(scope)).orderBy(desc(subjectAttributes.recordedAt)).limit(1)
  const current = latest ? decodeRow(latest) : null

  const changed: ChangedAttribute[] = []
  if (input.sex !== undefined && input.sex !== current?.sex) changed.push('sex')
  if (input.birth !== undefined && input.birth !== current?.birth) changed.push('birth')
  // `arm: null` borra una rama mal cargada: es un cambio respecto de tener una.
  if (input.arm !== undefined && input.arm !== current?.arm) changed.push('arm')
  if (changed.length === 0) throw new AttributeServiceError('no_change')

  const sex = input.sex ?? current?.sex ?? null
  const birth = input.birth ?? current?.birth ?? null
  const arm = input.arm !== undefined ? input.arm : current?.arm ?? null
  const [row] = await tx
    .insert(subjectAttributes)
    .values({
      organizationId: scope.orgId,
      studyId: scope.studyId,
      subjectId: scope.subjectId,
      sexEncrypted: sex === null ? null : encryptClinicalContent(sex),
      birthMonthEncrypted: birth === null ? null : encryptClinicalContent(birth),
      armEncrypted: arm === null ? null : encryptClinicalContent(arm),
      recordedBy: actorId,
    })
    .returning({ id: subjectAttributes.id })
  return { id: row!.id, changed }
}
