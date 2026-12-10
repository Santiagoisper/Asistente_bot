import type { LabSource } from '@ichtys/clinical'

/**
 * Qué se muestra de dónde salió un valor de laboratorio y de qué día es la muestra (nota C4,
 * decisiones D1, D2 y D5 de `docs/decisions/huella-y-procedencia-de-archivos.md`).
 *
 * Solo lee lo que está guardado y no lo completa: un valor sin `source` dice «sin origen
 * registrado» y un valor sin fecha, o con fecha `null`, dice «fecha de muestra desconocida».
 * Nunca se rellena con la fecha de carga. Sin dependencias: lo importan componentes de cliente.
 */
export type LabProvenanceInput = {
  /** El tipo real del esquema: así el valor de la ficha sigue siendo el mismo que guarda el perfil. */
  source?: Readonly<LabSource>
  sampleDate?: string | null
}

const ORIGIN: Record<'lab_report' | 'evolution' | 'pasted_text', string> = {
  lab_report: 'informe de laboratorio',
  evolution: 'evolución',
  pasted_text: 'texto pegado',
}

/** `2026-09-24` → `24/09/2026`, sin pasar por `Date` (un huso horario no puede correr el día). */
export function formatSampleDate(sampleDate: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(sampleDate)
  return match ? `${match[3]}/${match[2]}/${match[1]}` : null
}

export function labProvenanceText(lab: LabProvenanceInput): string {
  const date = typeof lab.sampleDate === 'string' ? formatSampleDate(lab.sampleDate) : null
  const when = date ? `Muestra del ${date}` : 'Fecha de muestra desconocida'
  const origin = lab.source ? ORIGIN[lab.source.kind] : 'sin origen registrado'
  return `${when} · ${origin}`
}
