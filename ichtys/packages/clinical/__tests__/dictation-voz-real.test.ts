import { describe, expect, it } from 'vitest'
import { buildDictationDraft, joinSegmentTexts } from '../dictation'

/**
 * Dictado real de una persona (11/12/2026, iPad, sujeto de prueba): tramos tal como los devolvió el
 * transcriptor, sin tocar. Es el caso que mostró tres fallos de la plantilla:
 *  - un encabezado mal oído («Quiterios o desvíos», «¡Blan!» por «Plan») dejaba su contenido en el apartado anterior;
 *  - las muletillas sueltas («ehhmm», «Ehm...») llegaban al texto;
 *  - la presión y la frecuencia, dichas sin nombrar «Signos vitales», quedaban bajo «Eventos adversos» sin aviso.
 */
const TRAMOS_REALES = [
  ' Visita 2 del estudio, paciente de 38 años.',
  ' Motivo de la visita es un control programado.',
  ' evolución.',
  ' Bueno, refiere una buena tolerancia sin cabir en viva en sus hábitos, hace gimnasia, viene bien trabajado.',
  ' Está comiendo bien y todo lo asimila.',
  ' Medicación Actual.',
  ' Mexformina 850mg cada 12 horas, sin cambio, tiene buena adherencia.',
  ' ehhmm',
  ' Actril, 30 miligramos, buena adherencia.',
  ' Ehm...',
  ' y un profeno de 80 miligramos también buena delincción.',
  ' eventos adversos, ninguno desde la última visita.',
  ' sin novedades.',
  ' presión arterial',
  ' 142 sobre 73.',
  ' Frecuencia cardíaca.',
  ' 85.',
  ' examen físico.',
  ' Sin hallazgo de relevancia.',
  ' laboratorio.',
  ' Se toma muestra según el protocolo.',
  ' Impresión clínica.',
  ' Paciente está estable.',
  ' Quiterios o desvíos. No hay desvíos, sin desvíos al protocolo.',
  ' ¡Blan!',
  ' Bueno, continúa con el mismo tratamiento',
  ' para varias semanas. Próxima visita en cuatro semanas.',
]

const text = (draft: ReturnType<typeof buildDictationDraft>, id: string) => draft.blocks.find((block) => block.id === id)?.text ?? null

describe('dictado con voz real', () => {
  const draft = buildDictationDraft(joinSegmentTexts(TRAMOS_REALES))

  it('un encabezado mal oído abre su apartado: «Quiterios o desvíos» es «Criterios o desvíos»', () => {
    expect(text(draft, 'criterios')).toBe('No hay desvíos, sin desvíos al protocolo.')
    expect(text(draft, 'evaluacion')).toBe('Paciente está estable.')
  })

  it('un tramo de una sola palabra a una letra de un encabezado lo abre: «¡Blan!» es «Plan»', () => {
    expect(text(draft, 'plan')).toContain('continúa con el mismo tratamiento')
    expect(text(draft, 'proxima')).toContain('cuatro semanas')
  })

  it('las muletillas sueltas no llegan al texto', () => {
    const joined = joinSegmentTexts(TRAMOS_REALES)
    expect(joined).not.toMatch(/ehhmm|ehm/i)
    expect(draft.text).not.toMatch(/ehhmm|ehm/i)
  })

  it('avisa que la presión y la frecuencia quedaron fuera de «Signos vitales», sin moverlas', () => {
    expect(draft.vitalsElsewhere).toEqual(['eventos'])
    expect(text(draft, 'eventos')).toContain('142 sobre 73')
    expect(text(draft, 'vitales')).toBeNull()
  })
})

describe('defensas: lo que NO tiene que cambiar', () => {
  it('«Sin eventos adversos» en medio de una frase no abre apartado', () => {
    const draft = buildDictationDraft('Motivo de la visita. Control. Medicación actual. Metformina. Sin eventos adversos. Plan. Seguir igual.')
    expect(text(draft, 'medicacion')).toContain('Sin eventos adversos')
  })

  it('una palabra común parecida a «plan» dentro de una frase no abre apartado', () => {
    const joined = joinSegmentTexts([' Evaluación.', ' Paciente con buen plan de comidas.', ' Plan.', ' Seguir igual.'])
    const draft = buildDictationDraft(joined)
    expect(text(draft, 'plan')).toBe('Seguir igual.')
  })

  it('un tramo de una palabra que no se parece a ningún encabezado no se toca', () => {
    expect(joinSegmentTexts([' Bueno.', ' Control programado.'])).toBe('Bueno. Control programado.')
  })

  it('sin cifras fuera de lugar no hay aviso', () => {
    const draft = buildDictationDraft('Signos vitales. Presión arterial 132 sobre 84. Frecuencia cardíaca 72. Plan. Seguir igual.')
    expect(draft.vitalsElsewhere).toEqual([])
  })

  it('«presión arterial elevada» sin cifras en eventos adversos no avisa', () => {
    const draft = buildDictationDraft('Eventos adversos. Presión arterial elevada. Plan. Seguir igual.')
    expect(draft.vitalsElsewhere).toEqual([])
  })
})

describe('fármacos que el oído deformó', () => {
  const draft = buildDictationDraft(joinSegmentTexts(TRAMOS_REALES))
  const heard = (word: string) => draft.unknownMedications.find((item) => item.heard.toLowerCase() === word)

  it('marca «Mexformina» y sugiere Metformina, sin cambiar el texto', () => {
    expect(heard('mexformina')?.suggestion).toBe('Metformina')
    expect(text(draft, 'medicacion')).toContain('Mexformina 850mg')
  })

  it('marca «profeno» y propone Ibuprofeno y Ketoprofeno, sin elegir uno (calza con los dos)', () => {
    expect(heard('profeno')?.alternatives).toEqual(['Ibuprofeno', 'Ketoprofeno'])
    expect(heard('profeno')?.suggestion).toBeNull()
  })

  it('marca «Actril» aunque no tenga un parecido claro', () => {
    expect(heard('actril')).toBeDefined()
  })

  it('un fármaco bien dicho no genera aviso', () => {
    const ok = buildDictationDraft('Medicación actual. Metformina 850 mg cada 12 horas. Atorvastatina, 20 miligramos. Plan. Seguir igual.')
    expect(ok.unknownMedications).toEqual([])
  })

  it('«un comprimido de 500 mg» y «dosis de 50 mg» no son fármacos desconocidos', () => {
    const ok = buildDictationDraft('Medicación actual. Paracetamol, un comprimido de 500 mg. Dosis de 50 mg. Plan. Seguir igual.')
    expect(ok.unknownMedications).toEqual([])
  })

  it('sin dosis a continuación, una palabra rara no es un fármaco', () => {
    const ok = buildDictationDraft('Evolución. Refiere buena tolerancia y viene bien trabajado. Plan. Seguir igual.')
    expect(ok.unknownMedications).toEqual([])
  })
})

describe('revisión: falsos avisos y apartados mal abiertos', () => {
  const opens = (phrase: string, id: string) =>
    buildDictationDraft(`Motivo de la visita. Control. Plan. Seguir igual. ${phrase} 110.`).blocks.find((b) => b.id === id)?.text !== null &&
    buildDictationDraft(`${phrase} 110.`).blocks.find((b) => b.id === id)?.text !== null

  it('una palabra suelta parecida a un encabezado no abre apartado', () => {
    expect(opens('Medición de glucemia capilar', 'medicacion')).toBe(false)
    expect(opens('Educación sobre la dieta', 'medicacion')).toBe(false)
    expect(opens('Solución fisiológica', 'evolucion')).toBe(false)
  })

  it('«ácido acetilsalicílico 100 mg» y «ácido fólico 5 mg» no son desconocidos', () => {
    const d = buildDictationDraft('Medicación actual. Ácido acetilsalicílico 100 mg. Ácido fólico, 5 mg. Plan. Seguir igual.')
    expect(d.unknownMedications).toEqual([])
  })

  it('una fecha o una escala de dolor no son presión', () => {
    const d = buildDictationDraft('Eventos adversos. Dolor 10 sobre 10. Próxima visita el 15/12. Plan. Seguir igual.')
    expect(d.vitalsElsewhere).toEqual([])
  })

  it('en texto corrido no se avisa de un apartado que no existe', () => {
    const d = buildDictationDraft('Paciente de 38 años, presión 142 sobre 73, refiere buena tolerancia.')
    expect(d.layout).toBe('narrative')
    expect(d.vitalsElsewhere).toEqual([])
  })
})
