import { editDistance, plain } from './text'
import type { DictationBlock, DictationBlockId } from './template'

/**
 * Nombres de fármacos de uso frecuente en consulta ambulatoria y ensayos clínicos en español,
 * sin tildes y en minúsculas. Es una lista de arranque, NO una autoridad clínica: sirve solo para
 * avisar «este nombre no lo reconozco, revisalo». Nunca corrige el texto por su cuenta.
 * Agregar nombres acá (o pasar `extra` a `findUnknownMedications`) amplía lo que se reconoce sin avisar.
 */
export const KNOWN_MEDICATIONS: readonly string[] = [
  // Diabetes y metabolismo
  'metformina', 'glibenclamida', 'glimepirida', 'gliclazida', 'sitagliptina', 'vildagliptina', 'linagliptina',
  'saxagliptina', 'empagliflozina', 'dapagliflozina', 'canagliflozina', 'liraglutida', 'semaglutida', 'dulaglutida',
  'insulina', 'pioglitazona', 'acarbosa', 'levotiroxina', 'metimazol', 'propiltiouracilo',
  // Lípidos
  'atorvastatina', 'rosuvastatina', 'simvastatina', 'pravastatina', 'pitavastatina', 'ezetimibe', 'fenofibrato',
  'gemfibrozil', 'bezafibrato', 'omega',
  // Cardiovascular
  'enalapril', 'lisinopril', 'ramipril', 'captopril', 'perindopril', 'losartan', 'valsartan', 'telmisartan',
  'candesartan', 'irbesartan', 'olmesartan', 'amlodipina', 'nifedipina', 'diltiazem', 'verapamilo', 'atenolol',
  'bisoprolol', 'metoprolol', 'carvedilol', 'propranolol', 'nebivolol', 'hidroclorotiazida', 'clortalidona',
  'indapamida', 'furosemida', 'espironolactona', 'eplerenona', 'torasemida', 'amiodarona', 'digoxina',
  'warfarina', 'acenocumarol', 'rivaroxaban', 'apixaban', 'dabigatran', 'edoxaban', 'clopidogrel', 'ticagrelor',
  'prasugrel', 'aspirina', 'acido acetilsalicilico', 'nitroglicerina', 'isosorbide', 'ivabradina', 'sacubitrilo',
  'hidralazina', 'clonidina', 'metildopa', 'doxazosina',
  // Analgésicos y antiinflamatorios
  'paracetamol', 'ibuprofeno', 'naproxeno', 'diclofenac', 'diclofenaco', 'ketorolac', 'ketoprofeno', 'meloxicam',
  'celecoxib', 'etoricoxib', 'dipirona', 'metamizol', 'tramadol', 'codeina', 'morfina', 'oxicodona', 'fentanilo',
  'prednisona', 'prednisolona', 'metilprednisolona', 'dexametasona', 'hidrocortisona', 'betametasona',
  // Digestivo
  'omeprazol', 'esomeprazol', 'pantoprazol', 'lansoprazol', 'rabeprazol', 'ranitidina', 'famotidina', 'domperidona',
  'metoclopramida', 'ondansetron', 'loperamida', 'mesalazina', 'sucralfato', 'lactulosa',
  // Neurología y psiquiatría
  'sertralina', 'fluoxetina', 'escitalopram', 'citalopram', 'paroxetina', 'venlafaxina', 'duloxetina', 'mirtazapina',
  'amitriptilina', 'bupropion', 'trazodona', 'clonazepam', 'alprazolam', 'lorazepam', 'diazepam', 'bromazepam',
  'zolpidem', 'quetiapina', 'olanzapina', 'risperidona', 'aripiprazol', 'haloperidol', 'litio', 'valproato',
  'carbamazepina', 'lamotrigina', 'levetiracetam', 'topiramato', 'fenitoina', 'gabapentina', 'pregabalina',
  'levodopa', 'pramipexol', 'donepezilo', 'memantina', 'sumatriptan',
  // Respiratorio y alergia
  'salbutamol', 'budesonida', 'formoterol', 'salmeterol', 'fluticasona', 'tiotropio', 'montelukast', 'loratadina',
  'cetirizina', 'desloratadina', 'fexofenadina', 'bilastina',
  // Antiinfecciosos
  'amoxicilina', 'ampicilina', 'cefalexina', 'cefuroxima', 'ceftriaxona', 'azitromicina', 'claritromicina',
  'ciprofloxacina', 'levofloxacina', 'moxifloxacina', 'doxiciclina', 'trimetoprima', 'sulfametoxazol', 'nitrofurantoina',
  'metronidazol', 'clindamicina', 'vancomicina', 'fluconazol', 'aciclovir', 'valaciclovir', 'oseltamivir',
  'ivermectina', 'albendazol',
  // Reumatología, urología, hormonas, otros
  'metotrexato', 'leflunomida', 'hidroxicloroquina', 'azatioprina', 'micofenolato', 'tacrolimus', 'ciclosporina',
  'adalimumab', 'etanercept', 'infliximab', 'alopurinol', 'febuxostat', 'colchicina', 'alendronato', 'risedronato',
  'calcio', 'colecalciferol', 'vitamina', 'hierro', 'acido folico', 'cianocobalamina', 'tamsulosina', 'finasterida',
  'sildenafil', 'tadalafilo', 'estradiol', 'progesterona', 'anastrozol', 'letrozol', 'tamoxifeno',
  'etinilestradiol', 'levonorgestrel', 'denosumab', 'teriparatida', 'placebo',
]

const KNOWN = new Set(KNOWN_MEDICATIONS)

/** Palabras que quedan pegadas a una dosis sin ser un fármaco («un comprimido de 500 mg»). */
const NOT_A_DRUG: ReadonlySet<string> = new Set([
  'dosis', 'cada', 'total', 'unas', 'unos', 'tomar', 'toma', 'tomando', 'comprimido', 'comprimidos', 'tableta',
  'tabletas', 'pastilla', 'pastillas', 'capsula', 'capsulas', 'ampolla', 'ampollas', 'gotas', 'sobre', 'sobres',
  'aproximadamente', 'diaria', 'diarias', 'diario', 'maxima', 'minima', 'inicial', 'actual', 'mayor', 'menor',
  'hasta', 'desde', 'entre', 'ademas', 'tambien', 'solo', 'unica', 'unico', 'mas', 'menos',
])

/**
 * Palabra (con tilde o sin ella) seguida de una dosis: «Metformina 850 mg», «Actril, 30 miligramos»,
 * «un profeno de 80 miligramos». Pegarse a la dosis es lo que distingue un fármaco de cualquier palabra.
 */
const DOSE_AFTER_NAME = /(?:([a-z]{3,})\s+)?([a-z]{4,})(?:\s+de)?[\s,;:]*\d+(?:[.,]\d+)?\s*(?:mg|miligramos?|mcg|microgramos?|ml|mililitros?|ui)\b/g

export interface UnknownMedication {
  /** Cómo quedó escrito en el texto. */
  heard: string
  /** Fármaco conocido parecido, si lo hay. Es una pista, no una corrección. */
  suggestion: string | null
  /** Apartado donde apareció. */
  block: DictationBlockId
}

function suggest(word: string, known: Iterable<string>): string | null {
  let best: string | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (const candidate of known) {
    // Un nombre cortado por el oído («profeno» por «ibuprofeno») está contenido en el verdadero.
    const contained = word.length >= 5 && (candidate.endsWith(word) || candidate.startsWith(word))
    const distance = contained ? 0 : editDistance(word, candidate)
    const limit = Math.max(1, Math.min(3, Math.floor(candidate.length * 0.25)))
    if (distance <= limit && distance < bestDistance) {
      best = candidate
      bestDistance = distance
    }
  }
  return best && best.charAt(0).toUpperCase() + best.slice(1)
}

/**
 * Nombres que van pegados a una dosis y no están en la lista de fármacos conocidos. El texto no se toca:
 * la persona decide si es un fármaco bien dicho que falta en la lista o un error del oído.
 */
export function findUnknownMedications(blocks: readonly DictationBlock[], extra: readonly string[] = []): UnknownMedication[] {
  const known = new Set([...KNOWN, ...extra.map(plain)])
  const found: UnknownMedication[] = []
  const seen = new Set<string>()
  for (const block of blocks) {
    if (block.text === null) continue
    const text = plain(block.text)
    // Se busca sobre el texto sin tildes y se recupera la escritura original por posición.
    for (const match of text.matchAll(DOSE_AFTER_NAME)) {
      const previous = match[1]
      const word = match[2]!
      // Nombres de dos palabras («ácido fólico 5 mg»): se reconocen juntos.
      if (previous && known.has(`${previous} ${word}`)) continue
      if (known.has(word) || NOT_A_DRUG.has(word) || seen.has(word)) continue
      seen.add(word)
      const start = match.index! + match[0].indexOf(word, previous ? previous.length : 0)
      found.push({
        heard: block.text.slice(start, start + word.length),
        suggestion: suggest(word, known),
        block: block.id,
      })
    }
  }
  return found
}
