import { verificarCadena } from '@ichtys/clinical'
import type { Rol } from '@ichtys/clinical'
import type { ConsultaStore } from './guardado'
import type { VistaConsulta } from './vista'

/**
 * Leer una consulta guardada para mostrarla en la pantalla de revisión (PROTOTIPO).
 *
 * Todo sale de lo guardado y se vuelve a verificar: la cadena de hashes se comprueba antes de
 * mostrar nada, y la vista se arma campo por campo (sin huella de voz, que nunca se guarda).
 * `baseHash` es la revisión que la pantalla va a editar: guardar y aprobar la citan, y si
 * alguien guardó antes el servidor las rechaza (`stale`) en vez de pisar.
 */
export type LecturaResult =
  | { status: 'ok'; vista: VistaConsulta; baseHash: string; numero: number; aprobada: boolean; esAutor: boolean }
  | { status: 'not_found' }
  | { status: 'corrupt' }

export async function leerConsulta(store: ConsultaStore, params: { orgId: string; studyId: string; subjectId: string; consultaId: string; actorId: string }): Promise<LecturaResult> {
  const consulta = await store.findConsulta(params.consultaId)
  if (!consulta) return { status: 'not_found' }
  const revisiones = await store.revisiones(consulta.id)
  if (revisiones.length === 0 || !verificarCadena(revisiones)) return { status: 'corrupt' }
  const ultima = revisiones[revisiones.length - 1]!
  const resumen: Record<Rol, number> = { medico: 0, paciente: 0, incierto: 0 }
  for (const t of consulta.tramos) resumen[t.rol] += 1
  // Mirar una consulta es acceso a datos clínicos: queda constancia, sin texto clínico (igual que `evolution.view`).
  await store.audit({
    orgId: params.orgId,
    studyId: params.studyId,
    userId: params.actorId,
    action: 'consulta.view',
    resourceType: 'consulta',
    resourceId: consulta.id,
    metadata: { subjectId: params.subjectId, numero: ultima.numero },
  })
  return {
    status: 'ok',
    vista: {
      tramos: consulta.tramos.map((t) => ({ id: t.id, inicioMs: t.inicioMs, finMs: t.finMs, texto: t.texto, rol: t.rol })),
      frases: ultima.frases.map((f) => ({ id: f.id, texto: f.texto, tramos: [...f.tramos] })),
      avisos: [...consulta.avisos],
      resumen,
    },
    baseHash: ultima.hash,
    numero: ultima.numero,
    aprobada: await store.hasAprobacion(consulta.id),
    esAutor: consulta.createdBy === params.actorId,
  }
}
