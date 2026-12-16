import { createHash } from 'node:crypto'
import { DICTATION_BLOCKS, NOT_MENTIONED, type DictationBlockId } from '@ichtys/clinical'
import { WORK_COPY_DISCLAIMER, type VisitPackage, type VisitPackageFlag } from './types'

/**
 * Arma el paquete de visita (ADR paquete-de-visita-salida-hce.md, §2) a partir
 * de datos YA LEÍDOS: la evolución descifrada y los metadatos de visita,
 * consentimiento y presencialidad. Función PURA: sin red, sin base, sin reloj
 * propio — el instante de generación lo pasa quien llama, para que el mismo
 * input dé siempre el mismo paquete (§4, contentHash estable).
 *
 * El texto de la evolución se parsea línea a línea con la MISMA plantilla del
 * dictado (`composeEvolutionDraft` escribe `Título: texto` o `Título: No
 * mencionado`, un renglón por apartado): la lista de apartados vive en un solo
 * lugar y este módulo no la duplica. Una línea cuyo rótulo no es de la
 * plantilla no se descarta jamás: va al texto libre.
 */

/** Metadatos de la visita tal como ya están leídos afuera. */
export interface VisitPackageVisitInput {
  label: string | null
  occurredOn: string | null
}

export interface VisitPackageInput {
  organizationId: string
  studyId: string
  subjectCode: string
  visit: VisitPackageVisitInput
  /** Instante del servidor al cerrar la visita (la fila de la evolución). */
  recordedAt: Date | string
  author: string
  packageVersion: number
  /** Texto de la evolución, descifrado, tal como quedó guardado. */
  evolutionText: string
  flags: VisitPackageFlag[]
  consent: VisitPackage['consent']
  presence: VisitPackage['presence']
  /** Metadatos de generación (§4); NO entran al contentHash. */
  generatedAt: Date | string
  generatedBy: string
}

interface ParsedEvolution {
  sections: VisitPackage['sections']
  freeText: string | null
}

/** `Título: resto` — el separador es el primer «:» de la línea. */
const LABEL_LINE = /^([^:\n]+):\s*(.*)$/

/**
 * Parte el texto guardado en apartados. Solo abre apartado el rótulo EXACTO de
 * la plantilla (el texto guardado lo escribe así `composeEvolutionDraft`);
 * cualquier otra línea se conserva en `freeText`: perder texto clínico por un
 * parser sería peor que cualquier hueco.
 */
export function parseEvolutionIntoSections(text: string): ParsedEvolution {
  const titles = new Map<string, DictationBlockId>(DICTATION_BLOCKS.map((block) => [block.title, block.id]))
  const blocksById = new Map<string, (typeof DICTATION_BLOCKS)[number]>(DICTATION_BLOCKS.map((block) => [block.id, block]))
  const sections: VisitPackage['sections'] = []
  const loose: string[] = []
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (line.length === 0) continue
    const match = LABEL_LINE.exec(line)
    if (match === null) {
      loose.push(line)
      continue
    }
    const blockId = titles.get(match[1]!.trim())
    if (blockId === undefined) {
      loose.push(line)
      continue
    }
    const rest = (match[2] ?? '').trim()
    // «No mencionado» no es negación clínica: el apartado quedó sin dictar (§2.4).
    // El borrador lo escribe sin puntuación, pero el cuadro se edita a mano antes
    // de guardar: se tolera el punto (o la coma) final al RECONOCERLO. El texto
    // de un apartado dictado jamás se modifica.
    const restWithoutFinalPunctuation = rest.replace(/[.,;]+$/, '').trim()
    const title = blocksById.get(blockId)!.title
    if (rest.length === 0 || restWithoutFinalPunctuation === NOT_MENTIONED) {
      sections.push({ id: blockId, title, valueStatus: 'not_mentioned' })
    } else {
      sections.push({ id: blockId, title, valueStatus: 'stated', text: rest })
    }
  }
  // Orden canónico: el de la plantilla, no el orden de aparición.
  const order = new Map<string, number>(DICTATION_BLOCKS.map((block, index) => [block.id, index]))
  sections.sort((a, b) => order.get(a.id)! - order.get(b.id)!)
  return { sections, freeText: loose.length > 0 ? loose.join('\n') : null }
}

/** Normaliza un instante que llega como Date o ISO a ISO fijo (determinismo del hash). */
const iso = (instant: Date | string): string =>
  (typeof instant === 'string' ? new Date(instant) : instant).toISOString()

/**
 * Cuerpo exportable que cubre el contentHash (§4): lo clínico, la
 * identificación y la versión. La generación (generatedAt/generatedBy) queda
 * afuera: dos generaciones del mismo contenido son LA MISMA copia.
 */
function hashableBody(pkg: Omit<VisitPackage, 'contentHash' | 'generatedAt' | 'generatedBy'>): string {
  return JSON.stringify({
    workCopyDisclaimer: pkg.workCopyDisclaimer,
    organizationId: pkg.organizationId,
    studyId: pkg.studyId,
    subjectCode: pkg.subjectCode,
    visit: pkg.visit,
    recordedAt: pkg.recordedAt,
    author: pkg.author,
    packageVersion: pkg.packageVersion,
    sections: pkg.sections,
    freeText: pkg.freeText,
    flags: pkg.flags,
    consent: pkg.consent,
    presence: pkg.presence,
  })
}

/** Arma el paquete de visita: parsea la evolución, ordena y sella el contenido. */
export function buildVisitPackage(input: VisitPackageInput): VisitPackage {
  const { sections, freeText } = parseEvolutionIntoSections(input.evolutionText)
  const base = {
    workCopyDisclaimer: WORK_COPY_DISCLAIMER,
    organizationId: input.organizationId,
    studyId: input.studyId,
    subjectCode: input.subjectCode,
    visit: { label: input.visit.label, occurredOn: input.visit.occurredOn },
    recordedAt: iso(input.recordedAt),
    author: input.author,
    packageVersion: input.packageVersion,
    sections,
    freeText,
    flags: input.flags,
    consent: input.consent,
    presence: input.presence,
  }
  return {
    ...base,
    contentHash: createHash('sha256').update(hashableBody(base)).digest('hex'),
    generatedAt: iso(input.generatedAt),
    generatedBy: input.generatedBy,
  }
}
