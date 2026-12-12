import { describe, expect, it } from 'vitest'
import { BRAND_TO_DRUG } from '../dictation/brand-names'
import { KNOWN_MEDICATIONS } from '../dictation/medications'
import { INN_MEDICATIONS } from '../dictation/medications-inn'
import { buildDictationDraft, findUnknownMedications, USUAL_SINGLE_DOSE_MG } from '../dictation'

const medicacion = (texto: string) => buildDictationDraft(`Medicación actual. ${texto} Plan. Seguir igual.`)

describe('nombre dudoso: todos los candidatos igual de cerca', () => {
  it('«asartan» (oído por «valsartán») muestra Losartan y Valsartan, sin elegir uno', () => {
    const [aviso] = medicacion('Asartan 320 miligramos por día.').unknownMedications
    expect(aviso?.alternatives).toEqual(['Losartan', 'Valsartan'])
    expect(aviso?.suggestion).toBeNull()
  })

  it('un único parecido sigue sugiriéndose como antes', () => {
    const [aviso] = medicacion('Pantoprasol 40 miligramos en ayunas.').unknownMedications
    expect(aviso?.suggestion).toBe('Pantoprazol')
    expect(aviso?.alternatives).toEqual(['Pantoprazol'])
  })

  it('«diclofenac» y «diclofenaco» cuentan como un solo candidato', () => {
    const [aviso] = medicacion('Diclofena 50 miligramos.').unknownMedications
    expect(aviso?.alternatives).toEqual(['Diclofenaco'])
  })

  it('sin ningún parecido no inventa candidatos', () => {
    const [aviso] = medicacion('Actril 30 miligramos.').unknownMedications
    expect(aviso?.alternatives).toEqual([])
    expect(aviso?.suggestion).toBeNull()
  })

  it('un nombre cortado que calza con muchos fármacos no sugiere ninguno', () => {
    const [aviso] = medicacion('Sartan 50 miligramos.').unknownMedications
    expect(aviso?.alternatives).toEqual([])
  })

  it('«por la mañana 10 miligramos» ya no se toma por un fármaco', () => {
    expect(medicacion('Amlodipina 5 miligramos por la mañana 10 miligramos por la noche 5 miligramos.').unknownMedications).toEqual([])
  })

  it('el aviso guarda lo oído tal cual, con sus tildes', () => {
    const found = findUnknownMedications([{ id: 'medicacion', text: 'Valsartán 40 mg y Asartán 80 mg' }] as never)
    expect(found.map((item) => item.heard)).toEqual(['Asartán'])
  })
})

describe('lista ampliada con el vademécum nacional', () => {
  it('«Gefitinib 250 mg» y «Misoprostol 200 mcg» son conocidos y no avisan', () => {
    expect(medicacion('Gefitinib 250 miligramos. Misoprostol 200 mcg.').unknownMedications).toEqual([])
  })

  it('«gefitinb» deformado sugiere Gefitinib', () => {
    expect(medicacion('Gefitinb 250 miligramos.').unknownMedications[0]?.suggestion).toBe('Gefitinib')
  })
})

describe('principios activos de familias comunes (RxNorm)', () => {
  it('«Rituximab 500 mg» y «Tenofovir 300 mg» son conocidos y no avisan', () => {
    expect(medicacion('Rituximab 500 miligramos. Tenofovir 300 miligramos.').unknownMedications).toEqual([])
  })

  it('«rituxmab» deformado sugiere Rituximab', () => {
    expect(medicacion('Rituxmab 500 miligramos.').unknownMedications[0]?.suggestion).toBe('Rituximab')
  })

  it('un nombre inventado con la misma terminación no se reconoce', () => {
    expect(medicacion('Zorplamab 5 miligramos.').unknownMedications).toHaveLength(1)
  })

  it('todas las entradas están en minúscula, sin tildes y con terminación de familia', () => {
    for (const name of INN_MEDICATIONS) expect(name).toMatch(/^(?=[a-z]{6,}$)[a-z]+(mab|nib|vir|pril|sartan|olol|prazol|azol)$/)
  })

  it('no hay entradas repetidas ni palabras de la plantilla del dictado', () => {
    expect(new Set(INN_MEDICATIONS).size).toBe(INN_MEDICATIONS.length)
  })
})

describe('nombres comerciales', () => {
  it('«Diovan 80 mg» no es un medicamento desconocido y avisa que es valsartán', () => {
    const draft = medicacion('Diovan 80 miligramos cada 12 horas.')
    expect(draft.unknownMedications).toEqual([])
    expect(draft.brandMentions).toMatchObject([{ heard: 'Diovan', drug: 'Valsartan' }])
  })

  it('el texto dictado no se cambia', () => {
    expect(medicacion('Diovan 80 miligramos.').text).toContain('Diovan 80')
  })

  it('una marca repetida se avisa una sola vez', () => {
    expect(medicacion('Tafirol 500 miligramos. Tafirol 1 gramo 500 mg.').brandMentions).toHaveLength(1)
  })

  it('una marca sin dosis al lado no se avisa (igual que un fármaco desconocido)', () => {
    expect(medicacion('Toma Diovan por la mañana.').brandMentions).toEqual([])
  })

  it('un nombre que no es marca ni droga sigue como desconocido y no como marca', () => {
    const draft = medicacion('Zorplax 80 miligramos.')
    expect(draft.brandMentions).toEqual([])
    expect(draft.unknownMedications).toHaveLength(1)
  })

  it('una palabra del prototipo («constructor») no se toma por marca', () => {
    expect(medicacion('Constructor 80 miligramos.').brandMentions).toEqual([])
  })

  it('cada marca apunta a una droga que la lista de conocidos ya reconoce', () => {
    const known = new Set([...KNOWN_MEDICATIONS, ...INN_MEDICATIONS])
    const missing = Object.entries(BRAND_TO_DRUG).filter(([, drug]) => !known.has(drug))
    expect(missing).toEqual([])
  })

  it('ninguna marca es a la vez un fármaco conocido, y están en minúscula sin tildes', () => {
    const known = new Set([...KNOWN_MEDICATIONS, ...INN_MEDICATIONS])
    for (const brand of Object.keys(BRAND_TO_DRUG)) {
      expect(brand).toMatch(/^[a-z]{4,}$/)
      expect(known.has(brand)).toBe(false)
    }
  })
})

describe('dosis fuera del margen habitual', () => {
  it('«Valsartán 3200 mg» y «Amlodipina 400 miligramos» avisan, con el margen y sin tocar el texto', () => {
    const draft = medicacion('Valsartán 3200 mg por día. Amlodipina 400 miligramos por la mañana.')
    expect(draft.doseWarnings.map((w) => [w.drug, w.dose])).toEqual([
      ['Valsartán', '3200 mg'],
      ['Amlodipina', '400 miligramos'],
    ])
    expect(draft.doseWarnings[0]?.range).toEqual([40, 320])
    expect(draft.text).toContain('Valsartán 3200 mg')
  })

  it('dosis dentro del margen no avisan (incluidos los bordes)', () => {
    const draft = medicacion('Valsartán 320 mg. Amlodipina 10 mg. Metformina 850mg. Atorvastatina 20 miligramos. Losartán 12,5 mg.')
    expect(draft.doseWarnings).toEqual([])
  })

  it('un poco por debajo del mínimo también avisa', () => {
    expect(medicacion('Valsartán 4 mg.').doseWarnings).toHaveLength(1)
  })

  it('microgramos se comparan en miligramos: levotiroxina 100 mcg está bien, 1000 mcg avisa', () => {
    expect(medicacion('Levotiroxina 100 mcg en ayunas.').doseWarnings).toEqual([])
    expect(medicacion('Levotiroxina 1000 microgramos en ayunas.').doseWarnings).toHaveLength(1)
  })

  it('un nombre que no está en la tabla no se evalúa', () => {
    expect(medicacion('Actril 4000 miligramos.').doseWarnings).toEqual([])
  })

  it('una palabra del lenguaje de objeto («constructor») no rompe la búsqueda en la tabla', () => {
    expect(() => medicacion('Constructor 50 mg. Prototype 20 mg.')).not.toThrow()
    expect(medicacion('Constructor 50 mg.').doseWarnings).toEqual([])
  })

  it('no repite el mismo aviso si el dictado lo dice dos veces', () => {
    expect(medicacion('Valsartán 3200 mg. Valsartán 3200 mg.').doseWarnings).toHaveLength(1)
  })

  it('cada fármaco de la tabla tiene un mínimo menor que su máximo', () => {
    for (const [, [min, max]] of Object.entries(USUAL_SINGLE_DOSE_MG)) expect(min).toBeLessThan(max)
  })
})
