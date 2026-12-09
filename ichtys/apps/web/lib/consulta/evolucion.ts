import { verificarCadena } from '@ichtys/clinical'
import type { Revision } from '@ichtys/clinical'
import { detectPossiblePii } from '../subjects/phi-fields'
import { isAllowedVisitLabel } from '../subjects/visit-labels'
import type { ConsultaStore } from './guardado'

/**
 * Crear la evolución clínica de una consulta aprobada (docs/decisions/consulta-marco-legal.md). PROTOTIPO.
 *
 * Es un paso APARTE de aprobar: aprobar ya quedó registrado y no se toca. Reglas que cumple este archivo:
 * - Solo de una consulta ya aprobada, y solo por quien la aprobó (el autor de la evolución es quien
 *   firmó; otro investigador no la crea a nombre de un colega).
 * - El texto son exactamente las frases de la revisión aprobada, sin retranscribir (ICH E6(R3)):
 *   lo que se firmó es lo que queda en la historia.
 * - Una sola vez por consulta. Después, las correcciones van por la anulación que ya existe (D24).
 * - La evolución, el vínculo y la auditoría se confirman juntos o no se confirma nada: este servicio
 *   corre dentro de UNA transacción y la consulta está bloqueada mientras dura.
 *
 * Hay un segundo escritor de evoluciones (la ruta POST de evoluciones). Comparten las piezas que
 * deciden (rótulo de visita permitido, detección de datos personales, cifrado, auditoría `evolution.create`
 * en la misma transacción, propuesta de perfil); `evolucion-paridad.test.ts` vigila que este camino no se saltee ninguna.
 */

export interface EvolucionStore extends Pick<ConsultaStore, 'findConsulta' | 'revisiones' | 'audit'> {
  /** La aprobación de la consulta (única por consulta), o null si no está aprobada. */
  aprobacion(consultaId: string): Promise<{ revisionHash: string; approvedBy: string } | null>
  /** El id de la evolución ya creada desde esta consulta, o null. */
  evolucionDe(consultaId: string): Promise<string | null>
  /** Inserta la evolución (cifrada). Quien llama garantiza que está dentro de la transacción. */
  insertEvolucion(row: { content: string; visitLabel: string | null; authorUserId: string }): Promise<{ id: string }>
  /** `false`: ya había un vínculo (la fila es única por consulta). */
  insertVinculo(row: { consultaId: string; evolutionId: string; revisionHash: string; createdBy: string }): Promise<boolean>
}

export type CrearEvolucionResult =
  | { status: 'created'; evolutionId: string; content: string; piiWarnings: string[] }
  | { status: 'not_found' }
  | { status: 'not_approved' }
  | { status: 'not_approver' }
  | { status: 'invalid_visit_label' }
  | { status: 'already_created' }
  | { status: 'corrupt' }

export async function crearEvolucionDeConsulta(
  store: EvolucionStore,
  params: {
    orgId: string
    studyId: string
    subjectId: string
    actorId: string
    consultaId: string
    visitLabel: string | null
    /** Los rótulos de visita del protocolo (los genéricos ya los conoce `isAllowedVisitLabel`). */
    protocolVisitLabels: readonly string[]
  },
): Promise<CrearEvolucionResult> {
  const consulta = await store.findConsulta(params.consultaId)
  if (!consulta) return { status: 'not_found' }
  const aprobacion = await store.aprobacion(consulta.id)
  if (!aprobacion) return { status: 'not_approved' }
  if (aprobacion.approvedBy !== params.actorId) return { status: 'not_approver' }
  if (params.visitLabel !== null && !isAllowedVisitLabel(params.visitLabel, params.protocolVisitLabels)) return { status: 'invalid_visit_label' }
  if ((await store.evolucionDe(consulta.id)) !== null) return { status: 'already_created' }

  const revisiones = await store.revisiones(consulta.id)
  const aprobada = revisiones.find((r: Revision) => r.hash === aprobacion.revisionHash)
  if (revisiones.length === 0 || !verificarCadena(revisiones) || !aprobada) return { status: 'corrupt' }

  // Exactamente las frases aprobadas, en su orden. Sin resumir ni reescribir.
  const content = aprobada.frases.map((f) => f.texto).join('\n')
  const piiWarnings = detectPossiblePii(content)
  const evolucion = await store.insertEvolucion({ content, visitLabel: params.visitLabel, authorUserId: params.actorId })
  // Si el vínculo ya existía no se deja la evolución huérfana: el error deshace toda la transacción.
  if (!(await store.insertVinculo({ consultaId: consulta.id, evolutionId: evolucion.id, revisionHash: aprobada.hash, createdBy: params.actorId }))) {
    throw new Error('consulta_evolucion_duplicada')
  }
  await store.audit({
    orgId: params.orgId,
    studyId: params.studyId,
    userId: params.actorId,
    action: 'consulta.evolution.create',
    resourceType: 'consulta',
    resourceId: consulta.id,
    metadata: { subjectId: params.subjectId, evolutionId: evolucion.id, hash: aprobada.hash, contentLength: content.length, piiWarningCount: piiWarnings.length },
  })
  // Mismo evento que escribe el POST de evoluciones, para que quien lea la auditoría por evolución
  // vea TODAS las evoluciones, también las que nacen de una consulta. Sin texto clínico.
  await store.audit({
    orgId: params.orgId,
    studyId: params.studyId,
    userId: params.actorId,
    action: 'evolution.create',
    resourceType: 'clinical_evolution',
    resourceId: evolucion.id,
    metadata: { subjectId: params.subjectId, contentLength: content.length, piiWarningCount: piiWarnings.length, origin: 'consulta', consultaId: consulta.id, hash: aprobada.hash },
  })
  return { status: 'created', evolutionId: evolucion.id, content, piiWarnings }
}
