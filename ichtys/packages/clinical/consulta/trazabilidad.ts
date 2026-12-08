import { createHash } from 'node:crypto'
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

/** Lo que impide aprobar la nota: frases sin respaldo o apoyadas en voz dudosa. */
export function problemasDeAprobacion(
  revision: Revision,
  tramos: readonly TramoEtiquetado[],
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
