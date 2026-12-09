import { aprobarConsulta, bloqueos, nuevaRevision, problemasDeAprobacion, verificarCadena } from '@ichtys/clinical'
import type { Aviso, Frase, ResultadoConsulta, Revision, Rol } from '@ichtys/clinical'
import type { AuditLogParams } from '../chat/persistence'

/**
 * Guardar y aprobar una consulta asistida (docs/decisions/consulta-guardado.md). PROTOTIPO.
 *
 * Reglas que este archivo hace cumplir, porque son lo que el navegador no puede decidir:
 * - Los tramos y sus roles los fija el servidor al crear la consulta. Guardar una edición recibe
 *   solo las frases: si el cliente pudiera mandar roles, podría convertir un «incierto» en
 *   «médico» y saltarse `tramo_incierto`.
 * - Aprobar se calcula desde lo guardado (última revisión y tramos), nunca desde lo que muestre
 *   la pantalla. Quien aprueba y la hora los pone el servidor.
 * - Solo se agrega. Una edición es una revisión nueva encadenada por hash; si la pantalla se
 *   quedó con una revisión vieja, se rechaza (`stale`) en vez de pisar o bifurcar.
 * - Una consulta aprobada no se edita ni se aprueba de nuevo.
 *
 * El servicio no sabe de la base: habla con un `ConsultaStore` (el de verdad, dentro de una
 * transacción, está en `guardado-store.ts`). Quién puede guardar lo decide la ruta.
 */

/** Lo que se guarda de cada tramo. Sin `embedding` ni `similitud`: la huella de voz no se guarda. */
export interface TramoGuardado {
  id: string
  inicioMs: number
  finMs: number
  texto: string
  rol: Rol
}

/**
 * Qué significa el registro de aprobación (insumo de 21 CFR 11.50(a)(3), NO una firma electrónica conforme: R7).
 * Una lista cerrada que fija el servidor: el navegador no la manda ni la puede cambiar (el cuerpo es `.strict()`).
 */
export const APROBACION_SIGNIFICADO = 'aprobacion_responsable' as const

export interface ConsultaGuardada {
  id: string
  /** Quien creó la consulta: es la única persona que puede aprobarla. */
  createdBy: string
  tramos: TramoGuardado[]
  avisos: Aviso[]
}

export interface ConsultaStore {
  insertConsulta(row: { tramos: TramoGuardado[]; avisos: Aviso[]; createdBy: string }): Promise<string>
  /** La consulta dentro de su organización, estudio y sujeto, bloqueada hasta el final de la transacción. */
  findConsulta(consultaId: string): Promise<ConsultaGuardada | null>
  /** Las revisiones en orden de número. */
  revisiones(consultaId: string): Promise<Revision[]>
  /** `false`: otra persona guardó antes (la cadena es única por hash previo). */
  insertRevision(consultaId: string, revision: Revision, createdBy: string): Promise<boolean>
  hasAprobacion(consultaId: string): Promise<boolean>
  /** `false`: ya estaba aprobada (la fila es única por consulta). */
  insertAprobacion(row: { consultaId: string; revisionHash: string; avisosConfirmados: Aviso[]; approvedBy: string; approvedAt: Date; meaning: typeof APROBACION_SIGNIFICADO }): Promise<boolean>
  audit(entry: AuditLogParams): Promise<void>
}

interface Base {
  orgId: string
  studyId: string
  subjectId: string
  actorId: string
  now: Date
}

const auditBase = (p: Base) => ({ orgId: p.orgId, studyId: p.studyId, userId: p.actorId })

/** Copia campo por campo: un campo nuevo en el resultado no llega a la base sin que alguien lo decida. */
export function aTramosGuardados(tramos: ResultadoConsulta['tramos']): TramoGuardado[] {
  return tramos.map((t) => ({ id: t.id, inicioMs: t.inicioMs, finMs: t.finMs, texto: t.texto, rol: t.rol }))
}

export async function crearConsulta(
  store: ConsultaStore,
  params: Base & { resultado: Pick<ResultadoConsulta, 'tramos' | 'avisos' | 'revision'> },
): Promise<{ consultaId: string }> {
  const { resultado } = params
  // La primera revisión tiene que ser una cadena válida de una sola vuelta, sin predecesora.
  if (resultado.revision.numero !== 1 || resultado.revision.hashPrevio !== null || !verificarCadena([resultado.revision])) {
    throw new Error('consulta_primera_revision_invalida')
  }
  const consultaId = await store.insertConsulta({ tramos: aTramosGuardados(resultado.tramos), avisos: [...resultado.avisos], createdBy: params.actorId })
  if (!(await store.insertRevision(consultaId, resultado.revision, params.actorId))) throw new Error('consulta_primera_revision_no_guardada')
  await store.audit({
    ...auditBase(params),
    action: 'consulta.create',
    resourceType: 'consulta',
    resourceId: consultaId,
    metadata: { subjectId: params.subjectId, tramos: resultado.tramos.length, frases: resultado.revision.frases.length },
  })
  return { consultaId }
}

export type GuardarRevisionResult =
  | { status: 'saved'; numero: number; hash: string }
  | { status: 'not_found' }
  | { status: 'stale' }
  | { status: 'already_approved' }
  | { status: 'corrupt' }

/** Guarda una edición como revisión nueva. `baseHash` es el hash de la revisión que la persona estaba editando. */
export async function guardarRevision(
  store: ConsultaStore,
  params: Base & { consultaId: string; baseHash: string; frases: readonly Frase[] },
): Promise<GuardarRevisionResult> {
  const consulta = await store.findConsulta(params.consultaId)
  if (!consulta) return { status: 'not_found' }
  if (await store.hasAprobacion(consulta.id)) return { status: 'already_approved' }
  const revisiones = await store.revisiones(consulta.id)
  if (revisiones.length === 0 || !verificarCadena(revisiones)) return { status: 'corrupt' }
  const ultima = revisiones[revisiones.length - 1]!
  if (ultima.hash !== params.baseHash) return { status: 'stale' }

  const frases: Frase[] = params.frases.map((f) => ({ id: f.id, texto: f.texto, tramos: [...f.tramos] }))
  const nueva = nuevaRevision(params.actorId, params.now.toISOString(), frases, ultima)
  if (!(await store.insertRevision(consulta.id, nueva, params.actorId))) return { status: 'stale' }
  await store.audit({
    ...auditBase(params),
    action: 'consulta.revision.save',
    resourceType: 'consulta',
    resourceId: consulta.id,
    metadata: { subjectId: params.subjectId, numero: nueva.numero, frases: nueva.frases.length, hash: nueva.hash },
  })
  return { status: 'saved', numero: nueva.numero, hash: nueva.hash }
}

export type AprobarResult =
  | { status: 'approved'; hash: string }
  | { status: 'not_found' }
  | { status: 'not_creator' }
  | { status: 'stale' }
  | { status: 'already_approved' }
  | { status: 'blocked'; codigos: string[] }
  | { status: 'corrupt' }

/** Aprueba la última revisión guardada. `revisionHash` es la que la persona vio al aprobar. */
export async function aprobarGuardada(
  store: ConsultaStore,
  params: Base & { consultaId: string; revisionHash: string; confirmados: readonly Aviso[] },
): Promise<AprobarResult> {
  const consulta = await store.findConsulta(params.consultaId)
  if (!consulta) return { status: 'not_found' }
  // Solo aprueba quien hizo la consulta (decisión de Santiago, 9/12): otro colega con el mismo rol no.
  if (consulta.createdBy !== params.actorId) return { status: 'not_creator' }
  if (await store.hasAprobacion(consulta.id)) return { status: 'already_approved' }
  const revisiones = await store.revisiones(consulta.id)
  if (revisiones.length === 0 || !verificarCadena(revisiones)) return { status: 'corrupt' }
  const ultima = revisiones[revisiones.length - 1]!
  if (ultima.hash !== params.revisionHash) return { status: 'stale' }

  const pendientes = bloqueos({ problemas: problemasDeAprobacion(ultima, consulta.tramos), avisos: consulta.avisos, confirmados: params.confirmados })
  if (pendientes.length > 0) {
    return { status: 'blocked', codigos: pendientes.map((b) => (b.tipo === 'problema' ? b.problema.codigo : `aviso_sin_confirmar:${b.aviso}`)) }
  }
  // La misma regla, ahora como constancia: `aprobarConsulta` vuelve a comprobarla y arma el registro.
  const aprobacion = aprobarConsulta(ultima, consulta.tramos, consulta.avisos, params.confirmados, params.actorId, params.now.toISOString())
  const guardada = await store.insertAprobacion({
    consultaId: consulta.id,
    revisionHash: aprobacion.revision.hash,
    avisosConfirmados: aprobacion.avisosConfirmados,
    approvedBy: params.actorId,
    approvedAt: params.now,
    meaning: APROBACION_SIGNIFICADO,
  })
  if (!guardada) return { status: 'already_approved' }
  await store.audit({
    ...auditBase(params),
    action: 'consulta.approve',
    resourceType: 'consulta',
    resourceId: consulta.id,
    metadata: { subjectId: params.subjectId, hash: aprobacion.revision.hash, avisosConfirmados: aprobacion.avisosConfirmados, meaning: APROBACION_SIGNIFICADO },
  })
  return { status: 'approved', hash: aprobacion.revision.hash }
}
