/**
 * Consulta asistida (PROTOTIPO, solo datos simulados).
 *
 * Etiqueta cada tramo de una consulta como «médico», «paciente» o «incierto»
 * comparando su huella de voz (embedding) con la huella del médico, tomada
 * al leer «PACIENTE número X» al empezar. Aquí no se calcula el embedding:
 * llega ya hecho (un modelo real se elige después). Los tramos dudosos NO se
 * adivinan: quedan «incierto» y los resuelve una persona.
 */

export type Embedding = readonly number[]
export type Rol = 'medico' | 'paciente' | 'incierto'

export interface Tramo {
  id: string
  inicioMs: number
  finMs: number
  texto: string
  embedding: Embedding
}

export interface Huella {
  vector: number[]
  duracionMs: number
  /** Una huella con poca voz es débil: se marca para que el médico repita. */
  debil: boolean
}

export interface TramoEtiquetado extends Tramo {
  rol: Rol
  similitud: number
}

/** Por debajo de ~10 s de voz la huella confunde voces parecidas. */
export const DURACION_MINIMA_HUELLA_MS = 10_000
/**
 * Un tramo más corto que esto no se atribuye a nadie: con poco audio la huella
 * es inestable (en la prueba simulada, el único tramo dudoso fue el más corto).
 * El valor es provisional hasta medir con voces reales.
 */
export const DURACION_MINIMA_TRAMO_MS = 1_500
/** Similitud (coseno) desde la que un tramo se atribuye al médico. */
export const UMBRAL_MEDICO = 0.7
/** Por debajo de este valor se atribuye al paciente; entre ambos, «incierto». */
export const UMBRAL_PACIENTE = 0.45

export function cosine(a: Embedding, b: Embedding): number {
  if (a.length !== b.length || a.length === 0) {
    throw new Error('Los embeddings deben tener la misma longitud y no estar vacíos')
  }
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!
    na += a[i]! * a[i]!
    nb += b[i]! * b[i]!
  }
  if (na === 0 || nb === 0) return 0
  return dot / (Math.sqrt(na) * Math.sqrt(nb))
}

/** Promedia las muestras de enrolamiento (tramos del médico leyendo la frase). */
export function crearHuella(muestras: readonly Tramo[]): Huella {
  if (muestras.length === 0) throw new Error('Se necesita al menos una muestra de voz')
  const dim = muestras[0]!.embedding.length
  const suma = new Array<number>(dim).fill(0)
  let duracionMs = 0
  for (const m of muestras) {
    if (m.embedding.length !== dim) throw new Error('Embeddings de distinta longitud')
    m.embedding.forEach((v, i) => (suma[i]! += v))
    duracionMs += Math.max(0, m.finMs - m.inicioMs)
  }
  return {
    vector: suma.map((v) => v / muestras.length),
    duracionMs,
    debil: duracionMs < DURACION_MINIMA_HUELLA_MS,
  }
}

export function etiquetarTramos(tramos: readonly Tramo[], huella: Huella): TramoEtiquetado[] {
  return tramos.map((t) => {
    const similitud = cosine(t.embedding, huella.vector)
    // Con huella débil nunca se afirma «médico»: se pide una persona.
    let rol: Rol
    if (t.finMs - t.inicioMs < DURACION_MINIMA_TRAMO_MS) rol = 'incierto'
    else if (similitud >= UMBRAL_MEDICO) rol = huella.debil ? 'incierto' : 'medico'
    else if (similitud < UMBRAL_PACIENTE) rol = 'paciente'
    else rol = 'incierto'
    return { ...t, rol, similitud }
  })
}
