/**
 * Consulta asistida (PROTOTIPO, solo datos simulados).
 *
 * Etiqueta cada tramo de una consulta como «médico», «paciente» o «incierto».
 * La huella del médico se toma al leer «PACIENTE número X» al empezar, en la
 * misma sala. Aquí no se calcula el embedding: llega ya hecho (un modelo real
 * se elige después).
 *
 * Método: una consulta tiene dos voces, así que cada tramo se compara con la
 * huella del médico y con el centro de «la otra voz», que se deduce de la
 * propia consulta (agrupamiento en dos). Eso aguanta el ruido y el eco mucho
 * mejor que un número fijo. Pero el agrupamiento solo, con una consulta rara
 * (sin paciente, o con un acompañante) inventa etiquetas; por eso hay límites
 * absolutos: «médico» exige parecerse a la huella y «paciente» exige NO
 * parecerse. Lo que no cumple queda «incierto» y lo resuelve una persona.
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
/** Un tramo más corto que esto no se atribuye a nadie: con poco audio es inestable. */
export const DURACION_MINIMA_TRAMO_MS = 1_500
/** Diferencia mínima entre «se parece al médico» y «se parece a la otra voz». */
export const MARGEN_ENTRE_VOCES = 0.05
/** Para decir «médico», el tramo tiene que parecerse al menos así a la huella. */
export const SIMILITUD_MINIMA_MEDICO = 0.55
/** Para decir «paciente», el tramo no puede parecerse más que esto a la huella. */
export const SIMILITUD_MAXIMA_PACIENTE = 0.45
/**
 * «Paciente» exige al menos este número de tramos. Un tramo aislado que suena
 * distinto a la huella es igual de probable que sea el médico con ruido o eco
 * que un paciente que habló una vez; con uno solo no se puede saber, así que
 * se deja «incierto». Medido con el módulo real en 7 hablantes de prueba: baja
 * el médico→paciente de las consultas sin paciente de 1,36 % a 0,45 % (con 3
 * se pierde demasiado cuando el médico habla mucho más que el paciente).
 */
export const MINIMO_TRAMOS_PACIENTE = 2
/**
 * Calibrado con voces argentinas reales (OpenSLR 61, 13 hombres, acento y sexo
 * iguales): 6 hablantes para elegir, 7 para probar. Ver la descripción del PR
 * con los números y sus límites. Provisional hasta medir con consultorio real.
 */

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

function normalizar(v: readonly number[]): number[] {
  let n = 0
  for (const x of v) n += x * x
  n = Math.sqrt(n)
  return n === 0 ? v.map(() => 0) : v.map((x) => x / n)
}

function punto(a: readonly number[], b: readonly number[]): number {
  let d = 0
  for (let i = 0; i < a.length; i++) d += a[i]! * b[i]!
  return d
}

function promedio(vs: readonly number[][]): number[] {
  const out = new Array<number>(vs[0]!.length).fill(0)
  for (const v of vs) v.forEach((x, i) => (out[i]! += x / vs.length))
  return out
}

/**
 * Para cada tramo: cuánto se parece más al centro del médico que al de la otra
 * voz (positivo = médico). El centro del médico se ancla a la huella; el de la
 * otra voz arranca en los tramos menos parecidos a la huella.
 */
function ventajaDelMedico(X: readonly number[][], huella: readonly number[]): number[] {
  if (X.length < 2) return X.map(() => 0)
  const h = normalizar(huella)
  const orden = X.map((x, i) => [punto(x, h), i] as const).sort((a, b) => a[0] - b[0])
  const k = Math.max(1, Math.floor(X.length / 8))
  let cd = h
  let cp = normalizar(promedio(orden.slice(0, k).map(([, i]) => X[i]!)))
  for (let it = 0; it < 6; it++) {
    const deMedico = X.map((x) => punto(x, cd) > punto(x, cp))
    const a = X.filter((_, i) => deMedico[i])
    const b = X.filter((_, i) => !deMedico[i])
    if (a.length > 0) {
      const m = normalizar(promedio(a))
      cd = normalizar(h.map((x, i) => 0.5 * x + 0.5 * m[i]!))
    }
    if (b.length > 0) cp = normalizar(promedio(b))
  }
  return X.map((x) => punto(x, cd) - punto(x, cp))
}

export function etiquetarTramos(tramos: readonly Tramo[], huella: Huella): TramoEtiquetado[] {
  const X = tramos.map((t) => {
    if (t.embedding.length !== huella.vector.length) {
      throw new Error('Los embeddings deben tener la misma longitud y no estar vacíos')
    }
    return normalizar(t.embedding)
  })
  const ventaja = ventajaDelMedico(X, huella.vector)
  const etiquetados = tramos.map((t, i) => {
    const similitud = cosine(t.embedding, huella.vector)
    let rol: Rol = 'incierto'
    if (t.finMs - t.inicioMs >= DURACION_MINIMA_TRAMO_MS) {
      if (ventaja[i]! > MARGEN_ENTRE_VOCES && similitud >= SIMILITUD_MINIMA_MEDICO) {
        // Con huella débil nunca se afirma «médico»: se pide una persona.
        rol = huella.debil ? 'incierto' : 'medico'
      } else if (ventaja[i]! < -MARGEN_ENTRE_VOCES && similitud <= SIMILITUD_MAXIMA_PACIENTE) {
        rol = 'paciente'
      }
    }
    return { ...t, rol, similitud }
  })
  const hayPaciente = etiquetados.filter((t) => t.rol === 'paciente').length >= MINIMO_TRAMOS_PACIENTE
  return hayPaciente ? etiquetados : etiquetados.map((t) => (t.rol === 'paciente' ? { ...t, rol: 'incierto' as Rol } : t))
}
