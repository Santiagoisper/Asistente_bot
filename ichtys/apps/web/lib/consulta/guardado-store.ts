import { and, asc, consultaAprobaciones, consultaRevisiones, consultas, desc, eq } from '@ichtys/db'
import type { Aviso, Revision } from '@ichtys/clinical'
import { insertAuditLog, type DbTransaction } from '../audit/audited-write'
import { decryptClinicalContent, encryptClinicalContent } from '../subjects/phi-fields'
import type { ConsultaStore, TramoGuardado } from './guardado'

/**
 * El `ConsultaStore` de verdad: todo dentro de la transacción que recibe y acotado a la
 * organización, el estudio y el sujeto de quien llama. Lo que se escribe va cifrado campo por
 * campo (R5): los tramos y las frases nunca se guardan en claro.
 */
export interface ConsultaScope {
  orgId: string
  studyId: string
  subjectId: string
}

export function txConsultaStore(tx: DbTransaction, scope: ConsultaScope): ConsultaStore {
  const row = { organizationId: scope.orgId, studyId: scope.studyId, subjectId: scope.subjectId }
  const inScope = (table: typeof consultas | typeof consultaRevisiones | typeof consultaAprobaciones) =>
    [eq(table.organizationId, scope.orgId), eq(table.studyId, scope.studyId), eq(table.subjectId, scope.subjectId)] as const

  return {
    insertConsulta: async ({ tramos, avisos, createdBy }) => {
      const [created] = await tx
        .insert(consultas)
        .values({ ...row, contentEncrypted: encryptClinicalContent(JSON.stringify({ tramos, avisos })), createdBy })
        .returning({ id: consultas.id })
      if (!created) throw new Error('consulta_insert_failed')
      return created.id
    },

    // Bloqueo exclusivo: dos guardados o una aprobación al mismo tiempo se atienden de a uno.
    findConsulta: async (consultaId) => {
      const [found] = await tx
        .select({ id: consultas.id, contentEncrypted: consultas.contentEncrypted, createdBy: consultas.createdBy })
        .from(consultas)
        .where(and(eq(consultas.id, consultaId), ...inScope(consultas)))
        .for('update')
      if (!found) return null
      const content = JSON.parse(decryptClinicalContent(found.contentEncrypted)) as { tramos: TramoGuardado[]; avisos: Aviso[] }
      return { id: found.id, tramos: content.tramos, avisos: content.avisos, createdBy: found.createdBy }
    },

    revisiones: async (consultaId) => {
      const rows = await tx
        .select({ revisionEncrypted: consultaRevisiones.revisionEncrypted })
        .from(consultaRevisiones)
        .where(and(eq(consultaRevisiones.consultaId, consultaId), ...inScope(consultaRevisiones)))
        .orderBy(asc(consultaRevisiones.numero))
      return rows.map((r) => JSON.parse(decryptClinicalContent(r.revisionEncrypted)) as Revision)
    },

    insertRevision: async (consultaId, revision, createdBy) => {
      const inserted = await tx
        .insert(consultaRevisiones)
        .values({
          ...row,
          consultaId,
          numero: revision.numero,
          hash: revision.hash,
          hashPrevio: revision.hashPrevio ?? '',
          revisionEncrypted: encryptClinicalContent(JSON.stringify(revision)),
          createdBy,
        })
        .onConflictDoNothing()
        .returning({ id: consultaRevisiones.id })
      return inserted.length === 1
    },

    hasAprobacion: async (consultaId) => {
      const found = await tx
        .select({ id: consultaAprobaciones.id })
        .from(consultaAprobaciones)
        .where(and(eq(consultaAprobaciones.consultaId, consultaId), ...inScope(consultaAprobaciones)))
      return found.length > 0
    },

    insertAprobacion: async ({ consultaId, revisionHash, avisosConfirmados, approvedBy, approvedAt, meaning }) => {
      const inserted = await tx
        .insert(consultaAprobaciones)
        .values({ ...row, consultaId, revisionHash, avisosConfirmados: avisosConfirmados.join(','), approvedBy, approvedAt, meaning })
        .onConflictDoNothing()
        .returning({ id: consultaAprobaciones.id })
      return inserted.length === 1
    },

    audit: (entry) => insertAuditLog(tx, entry),
  }
}

export interface ConsultaDeLista {
  id: string
  createdAt: string
  esAutor: boolean
  aprobada: boolean
}

/** Las consultas de un participante, de la más nueva a la más vieja. Solo id, fecha y estado: nada clínico. */
export async function listarConsultas(tx: DbTransaction, scope: ConsultaScope, actorId: string): Promise<ConsultaDeLista[]> {
  const inScope = (table: typeof consultas | typeof consultaAprobaciones) =>
    [eq(table.organizationId, scope.orgId), eq(table.studyId, scope.studyId), eq(table.subjectId, scope.subjectId)] as const
  const filas = await tx
    .select({ id: consultas.id, createdAt: consultas.createdAt, createdBy: consultas.createdBy })
    .from(consultas)
    .where(and(...inScope(consultas)))
    .orderBy(desc(consultas.createdAt))
    .limit(50)
  const aprobadas = new Set((await tx.select({ id: consultaAprobaciones.consultaId }).from(consultaAprobaciones).where(and(...inScope(consultaAprobaciones)))).map((a) => a.id))
  return filas.map((f) => ({ id: f.id, createdAt: f.createdAt.toISOString(), esAutor: f.createdBy === actorId, aprobada: aprobadas.has(f.id) }))
}
