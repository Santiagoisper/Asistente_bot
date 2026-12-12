import { plain } from './text'
import type { DictationBlock, DictationBlockId } from './template'

/**
 * Rango de una toma suelta, en miligramos, para fármacos de uso frecuente en adultos.
 *
 * ATENCIÓN: son márgenes AMPLIOS y de arranque, no una guía clínica. Sirven para una sola cosa: avisar
 * «esta cifra se ve rara, revisala» cuando el oído deformó un número («trescientos veinte» → «350», «diez» → «400»).
 * Un valor dentro del rango no está «validado» y uno fuera no está «mal»: es solo una señal para mirar de nuevo.
 * Quien firma como responsable clínico debe revisar esta tabla antes de que se use con pacientes.
 */
export const USUAL_SINGLE_DOSE_MG: Readonly<Record<string, readonly [min: number, max: number]>> = {
  metformina: [250, 2000],
  valsartan: [40, 320],
  losartan: [12.5, 100],
  amlodipina: [2.5, 10],
  enalapril: [2.5, 40],
  atorvastatina: [5, 80],
  rosuvastatina: [5, 40],
  omeprazol: [10, 80],
  pantoprazol: [20, 80],
  hidroclorotiazida: [12.5, 50],
  levotiroxina: [0.025, 0.3],
  aspirina: [75, 1000],
  clopidogrel: [75, 600],
  furosemida: [10, 200],
  espironolactona: [12.5, 200],
  bisoprolol: [1.25, 10],
  carvedilol: [3.125, 50],
  warfarina: [1, 10],
  paracetamol: [250, 1000],
  ibuprofeno: [200, 800],
  tramadol: [25, 200],
  sertralina: [25, 200],
  escitalopram: [5, 20],
  clonazepam: [0.25, 4],
  prednisona: [1, 100],
}

export interface DoseWarning {
  /** El fármaco, tal como quedó escrito en el texto. */
  drug: string
  /** La dosis tal como quedó escrita («350 miligramos»). */
  dose: string
  /** Margen amplio que se usó para comparar, en miligramos. */
  range: readonly [min: number, max: number]
  /** Apartado donde apareció. */
  block: DictationBlockId
}

const DRUG_DOSE = /([a-z]{4,})(?:\s+de)?[\s,;:]*(\d+(?:[.,]\d+)?)\s*(mg|miligramos?|mcg|microgramos?)\b/g

/**
 * Dosis con un fármaco conocido que caen fuera del margen habitual. Solo mira nombres reconocidos y dosis en
 * cifras: si el oído deformó el nombre, el aviso de «nombre desconocido» ya salta; si la dosis viene en letras,
 * esta revisión no la lee. El texto nunca se toca.
 */
export function findDoseWarnings(blocks: readonly DictationBlock[]): DoseWarning[] {
  const found: DoseWarning[] = []
  const seen = new Set<string>()
  for (const block of blocks) {
    if (block.text === null) continue
    const text = plain(block.text)
    for (const match of text.matchAll(DRUG_DOSE)) {
      const drug = match[1]!
      const range = Object.hasOwn(USUAL_SINGLE_DOSE_MG, drug) ? USUAL_SINGLE_DOSE_MG[drug] : undefined
      if (!range) continue
      const amount = Number.parseFloat(match[2]!.replace(',', '.'))
      const mg = match[3]!.startsWith('mcg') || match[3]!.startsWith('micro') ? amount / 1000 : amount
      if (mg >= range[0] && mg <= range[1]) continue
      const key = `${drug}:${match[2]}${match[3]}`
      if (seen.has(key)) continue
      seen.add(key)
      const start = match.index! + match[0].indexOf(drug)
      found.push({
        drug: block.text.slice(start, start + drug.length),
        dose: block.text.slice(match.index! + match[0].indexOf(match[2]!, drug.length), match.index! + match[0].length),
        range,
        block: block.id,
      })
    }
  }
  return found
}
