import type { Aviso } from './entrada'
import type { Problema, Revision } from './trazabilidad'
import type { TramoEtiquetado } from './voiceprint'

/**
 * Qué impide aprobar una nota hoy (PROTOTIPO, solo datos simulados).
 *
 * Es la única regla de aprobación: la pantalla de revisión la usa para decidir si el botón
 * está habilitado y `aprobarConsulta` la usa para decidir si acepta la aprobación. Vive en
 * un módulo sin dependencias de Node (solo tipos) para que el navegador y el servidor
 * lean exactamente lo mismo.
 */

/**
 * Avisos que no impiden por sí solos, pero que una persona debe reconocer antes de aprobar:
 * - `sin_voz_de_paciente`: en toda la consulta habló una sola voz. Puede ser una consulta
 *   sin paciente o un fallo al separar las voces; el sistema no lo puede distinguir.
 * - `huella_debil`: la huella del médico tiene poca voz, así que las etiquetas de «quién
 *   habló» son menos de fiar en toda la consulta.
 * `sin_tramos` no figura acá: una consulta sin tramos produce una nota vacía, que ya es un
 * problema (`nota_vacia`) y no se aprueba ni confirmando.
 */
export const AVISOS_QUE_EXIGEN_CONFIRMACION: readonly Aviso[] = ['sin_voz_de_paciente', 'huella_debil']

export type Bloqueo =
  | { tipo: 'problema'; problema: Problema }
  | { tipo: 'aviso_sin_confirmar'; aviso: Aviso }

export interface EntradaBloqueos {
  problemas: readonly Problema[]
  avisos: readonly Aviso[]
  /** Avisos que la persona dijo haber leído y aceptar. */
  confirmados: readonly Aviso[]
}

/** Lista vacía = se puede aprobar. Primero los problemas, después los avisos sin confirmar. */
export function bloqueos({ problemas, avisos, confirmados }: EntradaBloqueos): Bloqueo[] {
  const out: Bloqueo[] = problemas.map((problema) => ({ tipo: 'problema', problema }))
  for (const aviso of avisos) {
    if (AVISOS_QUE_EXIGEN_CONFIRMACION.includes(aviso) && !confirmados.includes(aviso)) {
      out.push({ tipo: 'aviso_sin_confirmar', aviso })
    }
  }
  return out
}

/** Lo que impide aprobar la nota: frases sin respaldo o apoyadas en voz dudosa. */
export function problemasDeAprobacion(
  revision: Pick<Revision, 'frases'>,
  tramos: readonly Pick<TramoEtiquetado, 'id' | 'rol'>[],
): Problema[] {
  const porId = new Map(tramos.map((t) => [t.id, t]))
  const out: Problema[] = []
  // Una nota sin frases no tiene nada que contradecir: sin esto se aprobaría vacía.
  if (revision.frases.length === 0) {
    out.push({ codigo: 'nota_vacia', fraseId: '', detalle: 'La nota no tiene ninguna frase' })
  }
  for (const f of revision.frases) {
    if (f.tramos.length === 0) {
      out.push({ codigo: 'frase_sin_cita', fraseId: f.id, detalle: 'La frase no cita ningún audio' })
      continue
    }
    for (const id of f.tramos) {
      const t = porId.get(id)
      if (!t) {
        out.push({ codigo: 'cita_inexistente', fraseId: f.id, detalle: `No existe el tramo ${id}` })
      } else if (t.rol === 'incierto') {
        out.push({ codigo: 'tramo_incierto', fraseId: f.id, detalle: `El tramo ${id} no tiene hablante confirmado` })
      }
    }
  }
  return out
}
