import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Paridad entre los dos escritores de `clinical_evolutions` (docs/decisions/consulta-marco-legal.md).
 *
 * Hay dos caminos: el POST de evoluciones y «crear evolución desde una consulta aprobada». Si uno gana una
 * protección y el otro no, queda un camino más débil. Esta prueba es un tripwire estático: cada pieza que decide
 * tiene que aparecer en el POST Y en el camino nuevo. Si el POST suma una, esta prueba obliga a decidir
 * en voz alta si el camino nuevo la necesita (se suma acá con su motivo) o no.
 *
 * El camino nuevo es MÁS estricto que el POST en el cuerpo (`.strict()`, sin texto del navegador), por eso no se compara.
 *
 * Límite: mira que la pieza se use, no que se use bien; eso lo prueban `evolucion.test.ts` y la ruta.
 */
const WEB = join(__dirname, '..', '..', '..')
const read = (rel: string) => readFileSync(join(WEB, rel), 'utf8')

const POST = read('app/api/studies/[id]/subjects/[subjectId]/evolutions/route.ts')
const NUEVO = [
  'lib/consulta/evolucion.ts',
  'lib/consulta/evolucion-store.ts',
  'app/api/studies/[id]/subjects/[subjectId]/consultas/[consultaId]/evolucion/route.ts',
]
  .map(read)
  .join('\n')

const PIEZAS: Array<[string, RegExp]> = [
  ['rótulo de visita permitido', /\bisAllowedVisitLabel\b/],
  ['rótulos del protocolo', /\bloadStudyVisitLabels\b/],
  ['detección de datos personales', /\bdetectPossiblePii\b/],
  ['cifrado del contenido', /\bencryptClinicalContent\b/],
  ['auditoría evolution.create', /'evolution\.create'/],
  ['propuesta de perfil fuera de la transacción', /\bproposeProfileFromEvolution\b/],
  ['límite de ritmo de escritura', /'evolution_write'/],
  ['capacidad clinical.author', /'clinical\.author'/],
  ['error de clave de cifrado → 503', /\bPhiConfigError\b/],
]

describe('los dos escritores de evoluciones comparten las protecciones', () => {
  it.each(PIEZAS)('%s está en el POST y en el camino desde consulta', (_nombre, pieza) => {
    expect(POST).toMatch(pieza)
    expect(NUEVO).toMatch(pieza)
  })
})
