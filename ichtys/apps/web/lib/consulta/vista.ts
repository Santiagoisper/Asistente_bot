import type { Aviso, Frase, Problema, ResultadoConsulta, Rol } from '@ichtys/clinical'
import type { Bloqueo } from '@ichtys/clinical/consulta/bloqueos'

/**
 * Lo que la pantalla de revisión de «Consulta asistida» sabe de una consulta (PROTOTIPO).
 *
 * Es un recorte deliberado de `ResultadoConsulta`: sin `embedding` ni `similitud`. La huella de
 * voz es un dato biométrico del médico y el navegador no la necesita para nada: solo muestra
 * qué se dijo, quién y cuándo. Los campos se copian de a uno (no con spread) para que un campo
 * nuevo en el resultado nunca llegue al navegador sin que alguien lo decida.
 */
export interface VistaTramo {
  id: string
  inicioMs: number
  finMs: number
  texto: string
  rol: Rol
}

export interface VistaConsulta {
  tramos: VistaTramo[]
  frases: Frase[]
  avisos: Aviso[]
  resumen: Record<Rol, number>
}

export function aVista(r: ResultadoConsulta): VistaConsulta {
  return {
    tramos: r.tramos.map((t) => ({ id: t.id, inicioMs: t.inicioMs, finMs: t.finMs, texto: t.texto, rol: t.rol })),
    frases: r.revision.frases.map((f) => ({ id: f.id, texto: f.texto, tramos: [...f.tramos] })),
    avisos: [...r.avisos],
    resumen: { ...r.resumen },
  }
}

/** mm:ss de una marca en milisegundos. */
export function marca(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const mm = String(Math.floor(total / 60)).padStart(2, '0')
  const ss = String(total % 60).padStart(2, '0')
  return `${mm}:${ss}`
}

export const ROL_TEXTO: Record<Rol, string> = {
  medico: 'Médico',
  paciente: 'Paciente',
  incierto: 'Sin confirmar',
}

export const AVISO_TEXTO: Record<Aviso, { titulo: string; detalle: string }> = {
  huella_debil: {
    titulo: 'La huella de voz del médico es débil',
    detalle: 'Se grabó poca voz del médico, así que «quién habló» es menos confiable en toda esta consulta.',
  },
  sin_tramos: {
    titulo: 'No hay audio para armar la nota',
    detalle: 'La consulta no tiene ningún tramo de conversación. No hay nada que aprobar.',
  },
  sin_voz_de_paciente: {
    titulo: 'No se detectó la voz del paciente',
    detalle: 'En toda la consulta se oyó una sola voz. Puede ser una consulta sin paciente, o que el sistema no pudo separar las voces.',
  },
}

export function textoProblema(p: Problema): string {
  switch (p.codigo) {
    case 'nota_vacia':
      return 'La nota no tiene ninguna frase.'
    case 'frase_sin_cita':
      return 'Hay una frase que no cita ningún audio.'
    case 'cita_inexistente':
      return 'Hay una frase que cita un tramo de audio que no existe.'
    case 'tramo_incierto':
      return 'Hay una frase apoyada en un tramo donde no se pudo confirmar quién hablaba.'
  }
}

export function textoBloqueo(b: Bloqueo): string {
  return b.tipo === 'problema'
    ? textoProblema(b.problema)
    : `Falta confirmar el aviso: ${AVISO_TEXTO[b.aviso].titulo.toLowerCase()}.`
}

/** Un error cuyo mensaje se puede mostrar tal cual a la persona (nunca lleva texto clínico). */
export class ErrorDeConsulta extends Error {}
