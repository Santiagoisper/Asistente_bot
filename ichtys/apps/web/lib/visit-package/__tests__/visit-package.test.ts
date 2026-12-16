import { describe, expect, it } from 'vitest'
import { composeEvolutionDraft, DICTATION_BLOCKS, type DictationBlockId } from '@ichtys/clinical'
import { buildVisitPackage, type VisitPackageInput } from '../build-visit-package'
import { renderVisitPackageText } from '../render-visit-package-text'
import { WORK_COPY_DISCLAIMER, type VisitPackage } from '../types'

const TIME_ZONE = 'America/Argentina/Buenos_Aires'

/**
 * Evolución tal como la guarda la app: `Título: texto` un renglón por apartado,
 * armada con la MISMA composeEvolutionDraft del dictado. Si producción cambia el
 * formato, este fixture cambia con ella en vez de seguir probando un fantasma.
 */
const draftFrom = (texts: Partial<Record<DictationBlockId, string | null>>): string =>
  composeEvolutionDraft(DICTATION_BLOCKS.map((block) => ({ id: block.id, title: block.title, text: texts[block.id] ?? null })))

const baseInput = (): VisitPackageInput => ({
  organizationId: 'org-1',
  studyId: 'study-1',
  subjectCode: 'S-0001',
  visit: { label: 'Visita 3', occurredOn: '2026-12-15T13:00:00.000Z' },
  recordedAt: '2026-12-15T13:42:11.000Z',
  author: 'user_7',
  packageVersion: 1,
  evolutionText: draftFrom({
    apertura: 'Visita 3 del estudio. Paciente de 58 años.',
    motivo: 'Control programado.',
    evolucion: 'Refiere buena tolerancia, sin cambios en sus hábitos.',
    vitales: 'Presión arterial 132 sobre 84. Frecuencia cardíaca 72.',
    plan: 'Continúa con el mismo tratamiento.',
    proxima: 'En cuatro semanas.',
  }),
  flags: [{ id: 'corrections', label: '3 correcciones mientras dictaba' }],
  consent: {
    consentRecorded: true,
    consentTextVersion: '1',
    consentRecordedAt: '2026-12-15T12:58:02.000Z',
    consentTextSha256: 'ab'.repeat(32),
  },
  presence: { presenceStatus: 'verified', missingSide: null },
  generatedAt: '2026-12-15T13:43:00.000Z',
  generatedBy: 'visit-package@nivel-a',
})

describe('buildVisitPackage — el paquete a partir de datos ya leídos', () => {
  it('caso feliz: lo dictado queda stated con su texto, lo no dictado queda not_mentioned sin texto', () => {
    const pkg = buildVisitPackage(baseInput())

    const byId = new Map(pkg.sections.map((section) => [section.id, section]))
    expect(byId.get('vitales')).toEqual({
      id: 'vitales',
      title: 'Signos vitales',
      valueStatus: 'stated',
      text: 'Presión arterial 132 sobre 84. Frecuencia cardíaca 72.',
    })
    // Seis dictados, seis sin dictar: ni el texto ni el estado se inventan.
    expect(pkg.sections.filter((s) => s.valueStatus === 'stated')).toHaveLength(6)
    expect(pkg.sections.filter((s) => s.valueStatus === 'not_mentioned')).toHaveLength(6)
    for (const section of pkg.sections) {
      if (section.valueStatus !== 'stated') expect(section.text).toBeUndefined()
    }
    expect(pkg.freeText).toBeNull()
    expect(pkg.contentHash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('«No mencionado» no es negación: el apartado viaja not_mentioned y sin texto', () => {
    const pkg = buildVisitPackage({ ...baseInput(), evolutionText: draftFrom({ motivo: 'Control programado.' }) })

    const vitales = pkg.sections.find((section) => section.id === 'vitales')
    expect(vitales?.valueStatus).toBe('not_mentioned')
    expect(vitales?.text).toBeUndefined()

    const text = renderVisitPackageText(pkg, { timeZone: TIME_ZONE })
    expect(text).toContain('[vitales: no mencionado]')
    // El renglón crudo del dictado no viaja: el paquete muestra el hueco, no «No».
    expect(text).not.toContain('Signos vitales: No mencionado')
  })

  it('narrativo sin plantilla: sections queda vacío y todo el texto va a freeText', () => {
    const narrative = 'Paciente estable, continúa metformina 850 mg cada 12 horas.\nVuelve en cuatro semanas.'
    const pkg = buildVisitPackage({ ...baseInput(), evolutionText: narrative })

    expect(pkg.sections).toEqual([])
    expect(pkg.freeText).toBe(narrative)

    const text = renderVisitPackageText(pkg, { timeZone: TIME_ZONE })
    expect(text).toContain('Texto libre:')
    expect(text).toContain(narrative)
  })

  it('línea suelta mezclada con plantilla: se conserva en freeText, nunca se descarta', () => {
    const mixed = 'Motivo de la visita: Control programado.\nComentario al margen del equipo de enfermería.'
    const pkg = buildVisitPackage({ ...baseInput(), evolutionText: mixed })

    expect(pkg.sections).toHaveLength(1)
    expect(pkg.freeText).toBe('Comentario al margen del equipo de enfermería.')
  })

  it('orden canónico: sections quedan en el orden de la plantilla aunque el texto venga mezclado', () => {
    const scrambled = ['Plan: Continúa con el mismo tratamiento.', 'Motivo de la visita: Control programado.', 'Signos vitales: Presión arterial 132 sobre 84.'].join('\n')
    const pkg = buildVisitPackage({ ...baseInput(), evolutionText: scrambled })

    expect(pkg.sections.map((section) => section.id)).toEqual(['motivo', 'vitales', 'plan'])
  })

  it('«No mencionado.» con punto final (el cuadro se edita a mano): sigue siendo not_mentioned, no un dato', () => {
    const pkg = buildVisitPackage({ ...baseInput(), evolutionText: 'Signos vitales: No mencionado.' })

    expect(pkg.sections).toEqual([{ id: 'vitales', title: 'Signos vitales', valueStatus: 'not_mentioned' }])
    expect(renderVisitPackageText(pkg, { timeZone: TIME_ZONE })).toContain('[vitales: no mencionado]')
  })
})

describe('renderVisitPackageText — copiar y pegar en la HCE del centro', () => {
  it('cabecera de copia de trabajo primero, identificación, apartados y pie con versión y contenido', () => {
    const pkg = buildVisitPackage(baseInput())
    const text = renderVisitPackageText(pkg, { timeZone: TIME_ZONE })

    // La cabecera sale del propio paquete: el JSON y el texto no se desincronizan.
    const [firstDisclaimerLine, secondDisclaimerLine] = WORK_COPY_DISCLAIMER.split('\n')
    expect(text.startsWith(firstDisclaimerLine!)).toBe(true)
    expect(text).toContain(secondDisclaimerLine!)

    expect(text).toContain('Sujeto: S-0001')
    expect(text).toContain('Visita: Visita 3')
    // Horas con formatDateTime en la zona del centro, nunca la del servidor.
    expect(text).toContain('Visita registrada: 15/12/2026, 10:00:00')
    expect(text).toContain('Registrada: 15/12/2026, 10:42:11')
    expect(text).toContain('Autor: user_7')
    expect(text).toContain('Versión del paquete: 1')
    expect(text).toContain('Signos vitales: Presión arterial 132 sobre 84. Frecuencia cardíaca 72.')
    expect(text).toContain('Avisos del dictado:')
    expect(text).toContain('- 3 correcciones mientras dictaba')
    expect(text).toContain(`Copia verificable: versión 1 · contenido ${pkg.contentHash.slice(0, 12)}…`)
  })

  it('constancia de conformidad: hechos (versión · hora · huella), jamás el texto completo', () => {
    const pkg = buildVisitPackage(baseInput())
    const text = renderVisitPackageText(pkg, { timeZone: TIME_ZONE })

    expect(text).toContain('Constancia de conformidad del paciente: texto 1 · 15/12/2026, 09:58:02 · huella abababababab…')
    expect(text).toContain('Presencialidad de la visita: verificada')
  })

  it('sin registro de conformidad: la constancia dice «sin registro», sin inventar nada', () => {
    const pkg = buildVisitPackage({
      ...baseInput(),
      consent: { consentRecorded: false, consentTextVersion: null, consentRecordedAt: null, consentTextSha256: null },
    })

    expect(renderVisitPackageText(pkg, { timeZone: TIME_ZONE })).toContain('Constancia de conformidad del paciente: sin registro en Alphi')
  })
})

describe('presencialidad — un faltante no es una conclusión', () => {
  it('no_data se lee «sin dato» con el lado que falta, NUNCA «no presencial»', () => {
    const pkg = buildVisitPackage({
      ...baseInput(),
      presence: { presenceStatus: 'no_data', missingSide: 'recording' },
    })
    const text = renderVisitPackageText(pkg, { timeZone: TIME_ZONE })

    expect(text).toContain('Presencialidad de la visita: sin dato (falta la toma al iniciar la grabación)')
    // La prueba de rechazo: «no presencial» sería una conclusión que el dato no da.
    expect(text.toLowerCase()).not.toContain('no presencial')
  })

  it('no_data sin lado: sigue siendo un faltante, no una negación', () => {
    const pkg = buildVisitPackage({ ...baseInput(), presence: { presenceStatus: 'no_data', missingSide: null } })
    const text = renderVisitPackageText(pkg, { timeZone: TIME_ZONE })

    expect(text).toContain('Presencialidad de la visita: sin dato (sin tomas registradas)')
    expect(text.toLowerCase()).not.toContain('no presencial')
  })

  it('far es «a revisar» y verified «verificada»: el estado, sin metros ni coordenadas', () => {
    const far = renderVisitPackageText(buildVisitPackage({ ...baseInput(), presence: { presenceStatus: 'far', missingSide: null } }), { timeZone: TIME_ZONE })
    expect(far).toContain('Presencialidad de la visita: a revisar')
    expect(far.toLowerCase()).not.toContain('no presencial')
  })
})

describe('el JSON del paquete no lleva lo que la HCE no pide', () => {
  /** Recorre TODAS las claves, a cualquier profundidad, de lo que realmente se serializa. */
  const collectKeys = (value: unknown, keys: string[] = []): string[] => {
    if (Array.isArray(value)) {
      for (const item of value) collectKeys(item, keys)
      return keys
    }
    if (value !== null && typeof value === 'object') {
      for (const [key, inner] of Object.entries(value)) {
        keys.push(key)
        collectKeys(inner, keys)
      }
    }
    return keys
  }

  // Prohibido por concepto (§2.5): audio y sus segmentos, coordenadas y
  // distancia, exactitud del GPS, identificación directa del paciente, y el
  // TEXTO O TRAZO COMPLETO del consentimiento. Case-insensitive y recursivo
  // (el recorrido baja objetos y arrays). Word boundaries para no acusar
  // claves legítimas por substrings («label», «recordedAt», «title»).
  //
  // Del consentimiento viajan SOLO versión, hora y huella: `consentText` con
  // lookahead admite únicamente los sufijos del modelo (`Version`, `Sha256`,
  // también en snake_case) y prohibe todo lo demás — `consentTextSnapshot`,
  // `consent_text_snapshot`, `consentText` a secas, `consentTextPlain`…
  const FORBIDDEN_KEY =
    /audio|voice|wav|mp3|url|coord|latitude|longitude|accuracy|metro|metros|distance|distancia|name|nombre|apellido|surname|telefono|phone|strokes?|trazos?|track|(^|[^a-z])(lat|lng|lon|gps|dni|tel|recording|segments?)([^a-z]|$)|consent[_-]?text(?![_-]?(version|sha256))/i

  it('ninguna clave de coordenadas, audio ni identificación directa (recorrido de claves)', () => {
    const pkg = buildVisitPackage(baseInput())
    // Lo que viaja: el paquete serializado a JSON y vuelto a leer, no el objeto vivo.
    const roundTrip = JSON.parse(JSON.stringify(pkg)) as VisitPackage

    const forbidden = collectKeys(roundTrip).filter((key) => FORBIDDEN_KEY.test(key))
    expect(forbidden).toEqual([])
  })
})

describe('determinismo — mismo contenido, misma copia', () => {
  it('mismo input dos veces: mismo texto y mismo contentHash', () => {
    const first = buildVisitPackage(baseInput())
    const second = buildVisitPackage(baseInput())

    expect(second.contentHash).toBe(first.contentHash)
    expect(renderVisitPackageText(second, { timeZone: TIME_ZONE })).toBe(renderVisitPackageText(first, { timeZone: TIME_ZONE }))
  })

  it('regenerar después no cambia el contenido: generatedAt/generatedBy quedan fuera del hash', () => {
    const original = buildVisitPackage(baseInput())
    const regenerated = buildVisitPackage({
      ...baseInput(),
      generatedAt: '2026-12-16T09:00:00.000Z',
      generatedBy: 'regenerado a mano',
    })

    expect(regenerated.contentHash).toBe(original.contentHash)
  })

  it('contenido distinto → contentHash distinto', () => {
    const original = buildVisitPackage(baseInput())
    const edited = buildVisitPackage({
      ...baseInput(),
      evolutionText: baseInput().evolutionText + '\nPlan: sumar control de presión en casa',
    })

    expect(edited.contentHash).not.toBe(original.contentHash)
  })
})
