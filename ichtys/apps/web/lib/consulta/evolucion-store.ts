import { and, clinicalEvolutions, consultaAprobaciones, consultaEvoluciones, eq } from '@ichtys/db'
import type { DbTransaction } from '../audit/audited-write'
import { encryptClinicalContent } from '../subjects/phi-fields'
import type { EvolucionStore } from './evolucion'
import { txConsultaStore, type ConsultaScope } from './guardado-store'

/** El `EvolucionStore` de verdad: lo de la consulta lo pone `txConsultaStore`; acá, lo de la evolución. */
export function txEvolucionStore(tx: DbTransaction, scope: ConsultaScope): EvolucionStore {
  const consulta = txConsultaStore(tx, scope)
  const row = { organizationId: scope.orgId, studyId: scope.studyId, subjectId: scope.subjectId }
  return {
    findConsulta: consulta.findConsulta,
    revisiones: consulta.revisiones,
    audit: consulta.audit,

    aprobacion: async (consultaId) => {
      const [found] = await tx
        .select({ revisionHash: consultaAprobaciones.revisionHash, approvedBy: consultaAprobaciones.approvedBy })
        .from(consultaAprobaciones)
        .where(and(eq(consultaAprobaciones.consultaId, consultaId), eq(consultaAprobaciones.organizationId, scope.orgId), eq(consultaAprobaciones.studyId, scope.studyId), eq(consultaAprobaciones.subjectId, scope.subjectId)))
      return found ?? null
    },

    evolucionDe: async (consultaId) => {
      const [found] = await tx
        .select({ evolutionId: consultaEvoluciones.evolutionId })
        .from(consultaEvoluciones)
        .where(and(eq(consultaEvoluciones.consultaId, consultaId), eq(consultaEvoluciones.organizationId, scope.orgId), eq(consultaEvoluciones.studyId, scope.studyId), eq(consultaEvoluciones.subjectId, scope.subjectId)))
      return found?.evolutionId ?? null
    },

    insertEvolucion: async ({ content, visitLabel, authorUserId }) => {
      const [created] = await tx
        .insert(clinicalEvolutions)
        .values({ ...row, authorUserId, visitLabel, contentEncrypted: encryptClinicalContent(content), dictationTakes: null })
        .returning({ id: clinicalEvolutions.id })
      if (!created) throw new Error('evolution_insert_failed')
      return created
    },

    insertVinculo: async ({ consultaId, evolutionId, revisionHash, createdBy }) => {
      const inserted = await tx
        .insert(consultaEvoluciones)
        .values({ ...row, consultaId, evolutionId, revisionHash, createdBy })
        .onConflictDoNothing()
        .returning({ id: consultaEvoluciones.id })
      return inserted.length === 1
    },
  }
}
