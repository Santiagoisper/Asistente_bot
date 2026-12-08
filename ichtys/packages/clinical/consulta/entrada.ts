import {
  etiquetarTramos,
  type Huella,
  type Rol,
  type Tramo,
  type TramoEtiquetado,
} from './voiceprint'
import { bloqueos, problemasDeAprobacion } from './bloqueos'
import { nuevaRevision, type Aprobacion, type Frase, type Problema, type Revision } from './trazabilidad'

/**
 * Entrada única de «Consulta asistida» (PROTOTIPO, solo datos simulados).
 *
 * Une las tres piezas en un solo paso: etiqueta quién habla, pide el borrador
 * a un redactor y deja la primera revisión de la nota, encadenada por hash,
 * con todo lo que todavía impide aprobarla. No aprueba nada: eso lo hace una
 * persona con `aprobar`.
 */

/**
 * Lo único que ve el redactor de cada tramo. Sin embedding ni similitud: la
 * huella de voz es un dato biométrico del médico y no tiene por qué salir hacia
 * un modelo de lenguaje; el redactor solo necesita el texto y quién lo dijo.
 */
export interface TramoParaRedactar {
  id: string
  inicioMs: number
  finMs: number
  texto: string
  rol: Rol
}

/** Una frase del borrador. Los ids de frase los asigna `procesarConsulta`. */
export interface FraseBorrador {
  texto: string
  /** Ids de los tramos que respaldan la frase. */
  tramos: string[]
}

/**
 * Quien redacta el borrador (un modelo de lenguaje, más adelante). Su salida no
 * es de fiar: puede citar tramos que no existen o dejar frases sin cita. Eso no
 * rompe nada aquí; aparece como problema y bloquea la aprobación.
 */
export type Redactor = (
  tramos: readonly TramoParaRedactar[],
) => Promise<readonly FraseBorrador[]> | readonly FraseBorrador[]

export type Aviso = 'huella_debil' | 'sin_tramos' | 'sin_voz_de_paciente'

export interface EntradaConsulta {
  /** Huella del médico, tomada al leer «PACIENTE número X» en la misma sala. */
  huella: Huella
  tramos: readonly Tramo[]
  redactor: Redactor
  /** Quién produjo el borrador (queda en el registro de la revisión). */
  autor: string
  /** ISO-8601; lo inyecta quien llama para que sea comprobable. */
  fecha: string
}

export interface ResultadoConsulta {
  tramos: TramoEtiquetado[]
  /** Primera revisión de la nota, con el borrador tal cual lo escribió el redactor. */
  revision: Revision
  /** Lo que impide aprobar hoy. Vacío no significa «correcta»: significa «lista para que una persona la revise». */
  problemas: Problema[]
  avisos: Aviso[]
  resumen: Record<Rol, number>
  aprobable: boolean
}

function repetidos(ids: readonly string[]): string[] {
  const vistos = new Set<string>()
  const dup = new Set<string>()
  for (const id of ids) (vistos.has(id) ? dup : vistos).add(id)
  return [...dup]
}

export async function procesarConsulta(entrada: EntradaConsulta): Promise<ResultadoConsulta> {
  const dup = repetidos(entrada.tramos.map((t) => t.id))
  if (dup.length > 0) {
    // Las citas se hacen por id: con ids repetidos una cita podría apuntar a otra voz.
    throw new Error(`Hay tramos con el mismo id: ${dup.join(', ')}`)
  }

  const tramos = etiquetarTramos(entrada.tramos, entrada.huella)
  const resumen: Record<Rol, number> = { medico: 0, paciente: 0, incierto: 0 }
  for (const t of tramos) resumen[t.rol] += 1

  const avisos: Aviso[] = []
  if (entrada.huella.debil) avisos.push('huella_debil')
  if (tramos.length === 0) avisos.push('sin_tramos')
  else if (resumen.paciente === 0) avisos.push('sin_voz_de_paciente')

  const paraRedactar: TramoParaRedactar[] = tramos.map((t) => ({
    id: t.id,
    inicioMs: t.inicioMs,
    finMs: t.finMs,
    texto: t.texto,
    rol: t.rol,
  }))
  const borrador = tramos.length === 0 ? [] : await entrada.redactor(paraRedactar)
  const frases: Frase[] = borrador.map((f, i) => ({ id: `f${i + 1}`, texto: f.texto, tramos: f.tramos }))

  const revision = nuevaRevision(entrada.autor, entrada.fecha, frases)
  const problemas = problemasDeAprobacion(revision, tramos)
  return { tramos, revision, problemas, avisos, resumen, aprobable: bloqueos({ problemas, avisos, confirmados: [] }).length === 0 }
}

/** Aprobación de una consulta: además de quién y cuándo, deja constancia de los avisos que se reconocieron. */
export interface AprobacionConsulta extends Aprobacion {
  /** Avisos presentes en la consulta que exigían confirmación y que la persona confirmó. */
  avisosConfirmados: Aviso[]
}

/**
 * Aprueba la nota solo si no queda ningún bloqueo (`bloqueos`): ni problemas en las frases ni
 * avisos sin confirmar. Recalcula todo desde la revisión que recibe; no confía en lo que la
 * pantalla haya mostrado. La aprobación queda ligada al hash exacto de la revisión.
 */
export function aprobarConsulta(
  revision: Revision,
  tramos: readonly Pick<TramoEtiquetado, 'id' | 'rol'>[],
  avisos: readonly Aviso[],
  confirmados: readonly Aviso[],
  investigador: string,
  fecha: string,
): AprobacionConsulta {
  const pendientes = bloqueos({ problemas: problemasDeAprobacion(revision, tramos), avisos, confirmados })
  if (pendientes.length > 0) {
    const motivos = pendientes.map((b) => (b.tipo === 'problema' ? b.problema.codigo : `aviso_sin_confirmar:${b.aviso}`))
    throw new Error(`No se puede aprobar: ${motivos.join(', ')}`)
  }
  return {
    revision,
    investigador,
    fecha,
    // Solo cuenta lo que de verdad estaba presente (y se pudo confirmar): confirmar un aviso que no existe no deja rastro.
    avisosConfirmados: avisos.filter((a) => confirmados.includes(a)),
  }
}
