import { plain } from './text'
import type { DictationBlock, DictationBlockId } from './template'

/**
 * Nombres comerciales de uso común en Argentina y su principio activo (una sola droga por marca; las marcas de
 * combinaciones no están a propósito). Minúscula y sin tildes.
 *
 * NO es una guía clínica: es una ayuda para que el aviso diga «Diovan es valsartán» en vez de «medicamento
 * desconocido». Lo armó un asistente de memoria, sin una fuente oficial: antes de confiar en él lo tiene que
 * revisar quien firme como responsable clínico. Para ampliarlo hace falta una fuente (el Vademécum Nacional de
 * ANMAT lista nombres comerciales, pero no se consiguió completo).
 */
export const BRAND_TO_DRUG: Readonly<Record<string, string>> = {
  // Cardiovascular
  diovan: 'valsartan', cozaar: 'losartan', aprovel: 'irbesartan', atacand: 'candesartan', micardis: 'telmisartan',
  norvasc: 'amlodipina', concor: 'bisoprolol', tenormin: 'atenolol', zestril: 'lisinopril', renitec: 'enalapril',
  lasix: 'furosemida', aldactone: 'espironolactona', plavix: 'clopidogrel', xarelto: 'rivaroxaban',
  eliquis: 'apixaban', coumadin: 'warfarina', sintrom: 'acenocumarol', lipitor: 'atorvastatina',
  crestor: 'rosuvastatina', zocor: 'simvastatina', cardioaspirina: 'aspirina',
  // Diabetes y tiroides
  glucophage: 'metformina', januvia: 'sitagliptina', jardiance: 'empagliflozina', forxiga: 'dapagliflozina',
  victoza: 'liraglutida', ozempic: 'semaglutida', eutirox: 'levotiroxina', synthroid: 'levotiroxina',
  // Dolor e inflamación
  tafirol: 'paracetamol', ibupirac: 'ibuprofeno', actron: 'ibuprofeno', voltaren: 'diclofenac', tramal: 'tramadol',
  durogesic: 'fentanilo', oxycontin: 'oxicodona', meticorten: 'prednisona', celestone: 'betametasona',
  // Estómago
  losec: 'omeprazol', nexium: 'esomeprazol', pantozol: 'pantoprazol', zofran: 'ondansetron',
  motilium: 'domperidona', plasil: 'metoclopramida',
  // Alergia y respiratorio
  zyrtec: 'cetirizina', clarityne: 'loratadina', aerius: 'desloratadina', ventolin: 'salbutamol',
  spiriva: 'tiotropio', singulair: 'montelukast',
  // Infecciones
  zitromax: 'azitromicina', amoxil: 'amoxicilina', ciprobay: 'ciprofloxacina', flagyl: 'metronidazol',
  // Salud mental y neurología
  rivotril: 'clonazepam', trapax: 'lorazepam', alplax: 'alprazolam', xanax: 'alprazolam', lexotanil: 'bromazepam',
  valium: 'diazepam', zoloft: 'sertralina', lexapro: 'escitalopram', prozac: 'fluoxetina', seroquel: 'quetiapina',
  zyprexa: 'olanzapina', risperdal: 'risperidona', abilify: 'aripiprazol', lamictal: 'lamotrigina',
  tegretol: 'carbamazepina', keppra: 'levetiracetam', neurontin: 'gabapentina', lyrica: 'pregabalina',
  cymbalta: 'duloxetina', effexor: 'venlafaxina', ritalin: 'metilfenidato',
  // Otros
  viagra: 'sildenafil', cialis: 'tadalafilo', humira: 'adalimumab', enbrel: 'etanercept', remicade: 'infliximab',
  mabthera: 'rituximab', herceptin: 'trastuzumab', avastin: 'bevacizumab',
}

export interface BrandMention {
  /** Cómo quedó escrita la marca en el texto. */
  heard: string
  /** El principio activo (sin tildes, con mayúscula inicial). */
  drug: string
  block: DictationBlockId
}

/** Una palabra pegada a una dosis, como en el cotejo de fármacos desconocidos. */
const WORD_BEFORE_DOSE = /([a-z]{4,})(?:\s+de)?[\s,;:]*\d+(?:[.,]\d+)?\s*(?:mg|miligramos?|mcg|microgramos?|ml|mililitros?|ui)\b/g

/** Marcas dichas junto a una dosis. Informa de qué droga es; el texto no se toca. */
export function findBrandMentions(blocks: readonly DictationBlock[]): BrandMention[] {
  const found: BrandMention[] = []
  const seen = new Set<string>()
  for (const block of blocks) {
    if (block.text === null) continue
    const text = plain(block.text)
    for (const match of text.matchAll(WORD_BEFORE_DOSE)) {
      const word = match[1]!
      const drug = Object.hasOwn(BRAND_TO_DRUG, word) ? BRAND_TO_DRUG[word]! : null
      if (drug === null || seen.has(word)) continue
      seen.add(word)
      const start = match.index! + match[0].indexOf(word)
      found.push({ heard: block.text.slice(start, start + word.length), drug: drug.charAt(0).toUpperCase() + drug.slice(1), block: block.id })
    }
  }
  return found
}
