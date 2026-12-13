import { findBrandMentions, type BrandMention } from './brand-names'
import { applySpokenCorrections, type SpokenCorrection } from './corrections'
import { findDoseWarnings, type DoseWarning } from './dose-ranges'
import { findUnknownMedications, type UnknownMedication } from './medications'
import { collapseRepetitions, type RepetitionNotice } from './repetition'
import { plain } from './text'
import type { WeakSpeechSegment } from './segment-speech'
import { DICTATION_BLOCKS, NOT_MENTIONED, splitIntoBlocks, type DictationBlock, type DictationBlockId } from './template'

/**
 * `blocks`: la persona nombró los apartados al dictar; el borrador los ordena y deja
 * a la vista los que no nombró. `narrative`: dictó en texto corrido; el borrador
 * respeta su texto y no le agrega renglones que no dijo.
 */
export type DictationLayout = 'blocks' | 'narrative'

export interface DictationDraft {
  layout: DictationLayout
  blocks: DictationBlock[]
  corrections: SpokenCorrection[]
  /** Frases que el transcriptor repitió en bucle. Se dejó una; el tramo hay que revisarlo. */
  repetitions: RepetitionNotice[]
  /** Tramos de nivel bajo: escuchar la grabación antes de guardar. No se quita texto automáticamente. */
  weakSegments: WeakSpeechSegment[]
  /** Apartados de la plantilla que no se nombraron. En `narrative` es una lista de control, no un faltante. */
  missing: DictationBlockId[]
  /**
   * Apartados (que no son «Signos vitales») donde aparece una cifra de presión o de frecuencia cardíaca.
   * Es un aviso: el texto no se mueve, la persona decide si va a «Signos vitales».
   */
  vitalsElsewhere: DictationBlockId[]
  /**
   * Nombres pegados a una dosis que no están en la lista de fármacos conocidos («Mexformina 850 mg»).
   * Aviso con una pista de cuál podría ser; el texto no se corrige solo.
   */
  unknownMedications: UnknownMedication[]
  /**
   * Dosis de un fármaco conocido fuera del margen habitual («Valsartán 3200 mg»). Aviso para mirar de nuevo,
   * no un juicio clínico; el texto no se corrige solo.
   */
  doseWarnings: DoseWarning[]
  /** Nombres comerciales dichos con una dosis («Diovan 80 mg»): se avisa de qué droga son. El texto no se cambia. */
  brandMentions: BrandMention[]
  /** Texto listo para el cuadro de la evolución. */
  text: string
}

/** Presión: «142 sobre 73». Un segundo número menor de 30 es una fecha («15/12») o una escala («10 sobre 10»). */
const BLOOD_PRESSURE = /\b(\d{2,3})\s*(?:sobre|\/)\s*(\d{2,3})\b/g
const HEART_RATE = /\b(?:frecuencia\s+cardiaca|fc|pulso)\W+(?:de\W+)?\d{2,3}\b/

/** Apartados distintos de «Signos vitales» que traen una presión o una frecuencia con su cifra. */
export function findVitalsElsewhere(blocks: readonly DictationBlock[], layout: DictationLayout = 'blocks'): DictationBlockId[] {
  // En texto corrido todo queda en la apertura: no hay un apartado «Signos vitales» al que mandarlo.
  if (layout === 'narrative') return []
  return blocks
    .filter((block) => block.id !== 'vitales' && block.text !== null)
    .filter((block) => {
      const text = plain(block.text!)
      const pressure = [...text.matchAll(BLOOD_PRESSURE)].some((m) => Number(m[1]) >= 70 && Number(m[2]) >= 30)
      return pressure || HEART_RATE.test(text)
    })
    .map((block) => block.id)
}

/** La apertura no cuenta como faltante: es lo que se dijo antes del primer encabezado. */
const OPTIONAL: readonly DictationBlockId[] = ['apertura']

/** Con menos apartados nombrados que esto, o con casi todo dicho antes del primero, es texto corrido. */
const MIN_NAMED_BLOCKS = 3
const MAX_OPENING_SHARE = 0.5

const wordCount = (text: string | null): number => (text ? text.split(/\s+/).filter(Boolean).length : 0)

export function detectLayout(blocks: readonly DictationBlock[]): DictationLayout {
  const named = blocks.filter((block) => block.text !== null && !OPTIONAL.includes(block.id)).length
  const total = blocks.reduce((sum, block) => sum + wordCount(block.text), 0)
  const opening = wordCount(blocks.find((block) => block.id === 'apertura')?.text ?? null)
  if (named < MIN_NAMED_BLOCKS) return 'narrative'
  return total > 0 && opening / total > MAX_OPENING_SHARE ? 'narrative' : 'blocks'
}

export function composeEvolutionDraft(blocks: readonly DictationBlock[], layout: DictationLayout = 'blocks'): string {
  if (layout === 'narrative') {
    // Lo dicho, en el orden en que se dijo: sin el rótulo de la apertura y sin renglones «No mencionado».
    return blocks
      .filter((block) => block.text !== null)
      .map((block) => (OPTIONAL.includes(block.id) ? block.text : `${block.title}: ${block.text}`))
      .join('\n')
  }
  return blocks
    .filter((block) => block.text !== null || !OPTIONAL.includes(block.id))
    .map((block) => `${block.title}: ${block.text ?? NOT_MENTIONED}`)
    .join('\n')
}

/** De la transcripción al borrador: bucles del transcriptor, correcciones dictadas y, al final, los bloques. */
export function buildDictationDraft(transcript: string, weakSegments: readonly WeakSpeechSegment[] = []): DictationDraft {
  const cleaned = collapseRepetitions(transcript.replace(/\s+/g, ' ').trim())
  const corrected = applySpokenCorrections(cleaned.text)
  const blocks = splitIntoBlocks(corrected.text)
  const layout = detectLayout(blocks)
  const missing = blocks.filter((block) => block.text === null && !OPTIONAL.includes(block.id)).map((block) => block.id)
  return {
    layout,
    blocks,
    corrections: corrected.corrections,
    repetitions: cleaned.repetitions,
    weakSegments: [...weakSegments],
    missing,
    vitalsElsewhere: findVitalsElsewhere(blocks, layout),
    unknownMedications: findUnknownMedications(blocks),
    doseWarnings: findDoseWarnings(blocks),
    brandMentions: findBrandMentions(blocks),
    text: composeEvolutionDraft(blocks, layout),
  }
}

/**
 * Suma un dictado nuevo a un texto que ya estaba en el cuadro (D16): lo que la persona
 * agrega va a su apartado, no al final como un borrador entero más.
 *
 * - Si el texto ya está por apartados, cada apartado dictado se suma al suyo; uno que decía
 *   «No mencionado» pasa a tener lo dictado. Los renglones escritos a mano fuera de la
 *   plantilla se conservan, al final.
 * - Si el texto es corrido, lo nuevo se agrega debajo, con su título si lo nombró.
 * Nunca quita ni reemplaza lo que ya estaba escrito.
 */
export function mergeDictationAddition(currentText: string, addition: DictationDraft): string {
  const added = addition.blocks.filter((block) => block.text !== null)
  if (added.length === 0) return currentText
  if (currentText.trim().length === 0) return addition.text

  const existing = new Map<DictationBlockId, string>()
  const loose: string[] = []
  for (const line of currentText.split('\n')) {
    const block = DICTATION_BLOCKS.find((candidate) => line.startsWith(`${candidate.title}:`))
    if (!block) {
      if (line.trim().length > 0) loose.push(line)
      continue
    }
    const text = line.slice(block.title.length + 1).trim()
    const previous = existing.get(block.id)
    existing.set(block.id, previous && previous !== NOT_MENTIONED ? `${previous} ${text}` : text)
  }

  if (existing.size === 0) {
    const lines = added.map((block) => (OPTIONAL.includes(block.id) ? block.text! : `${block.title}: ${block.text}`))
    return [currentText.trimEnd(), ...lines].join('\n')
  }

  for (const block of added) {
    const previous = existing.get(block.id)
    existing.set(block.id, !previous || previous === NOT_MENTIONED ? block.text! : `${previous} ${block.text}`)
  }
  const lines = DICTATION_BLOCKS.filter((block) => existing.has(block.id)).map((block) => `${block.title}: ${existing.get(block.id)}`)
  return [...lines, ...loose].join('\n')
}
