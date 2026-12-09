import { createHash } from 'node:crypto'
import { problemasDeAprobacion } from './bloqueos'
import type { TramoEtiquetado } from './voiceprint'

/**
 * Nota de evolución con trazabilidad: cada frase cita los tramos de audio de
 * donde sale, y cada edición queda en un registro encadenado por hash
 * (quién, cuándo, qué cambió). Es lo que se pide a un sistema que genera
 * datos fuente en un ensayo clínico.
 */

export interface Frase {
  id: string
  texto: string
  /** Ids de los tramos de audio que respaldan la frase. */
  tramos: string[]
}

export interface Revision {
  numero: number
  autor: string
  /** ISO-8601; lo inyecta quien llama para que sea comprobable. */
  fecha: string
  frases: Frase[]
  hashPrevio: string | null
  hash: string
}

export interface Problema {
  codigo: 'nota_vacia' | 'frase_sin_cita' | 'cita_inexistente' | 'tramo_incierto'
  fraseId: string
  detalle: string
}

function hashRevision(r: Omit<Revision, 'hash'>): string {
  const payload = JSON.stringify([r.numero, r.autor, r.fecha, r.frases, r.hashPrevio])
  return createHash('sha256').update(payload).digest('hex')
}

export function nuevaRevision(
  autor: string,
  fecha: string,
  frases: Frase[],
  previa?: Revision,
): Revision {
  const base = {
    numero: (previa?.numero ?? 0) + 1,
    autor,
    fecha,
    frases: frases.map((f) => ({ ...f, tramos: [...f.tramos] })),
    hashPrevio: previa?.hash ?? null,
  }
  return { ...base, hash: hashRevision(base) }
}

/** Comprueba que el historial no fue alterado ni reordenado. */
export function verificarCadena(revisiones: readonly Revision[]): boolean {
  let previo: string | null = null
  for (const [i, r] of revisiones.entries()) {
    if (r.numero !== i + 1 || r.hashPrevio !== previo) return false
    const { hash, ...resto } = r
    if (hashRevision(resto) !== hash) return false
    previo = hash
  }
  return true
}

export interface Aprobacion {
  revision: Revision
  investigador: string
  fecha: string
}

/** Aprueba solo si no hay problemas; la aprobación queda ligada al hash exacto. */
export function aprobar(
  revision: Revision,
  tramos: readonly TramoEtiquetado[],
  investigador: string,
  fecha: string,
): Aprobacion {
  const problemas = problemasDeAprobacion(revision, tramos)
  if (problemas.length > 0) {
    throw new Error(`No se puede aprobar: ${problemas.map((p) => p.codigo).join(', ')}`)
  }
  return { revision, investigador, fecha }
}
