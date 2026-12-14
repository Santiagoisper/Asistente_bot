import { describe, expect, it } from 'vitest'
import { buildProcedureFilter, type FilterSubjectAttributes } from '../procedure-filter'

/**
 * Filtro de procedimientos por paciente (parte B3, doc de decisiones
 * datos-paciente-filtro-procedimientos.md §4): la clasificación de una visita
 * para UN sujeto. Los tres grupos siempre separados; un dato faltante nunca es
 * un «no corresponde» (D-P3) y la edad se evalúa a la fecha de la visita, no a
 * hoy.
 */

// Mediodía UTC: en cualquier zona horaria del host cae en el mismo año/mes.
const DIA = new Date('2026-12-14T12:00:00.000Z')

const paciente = (over: Partial<FilterSubjectAttributes> = {}): FilterSubjectAttributes => ({
  sex: 'femenino',
  birth: '1990-03',
  arm: null,
  ...over,
})

const visita = (
  procedures: string[],
  procedureRules?: { procedure: string; rule: Record<string, unknown> }[],
): Parameters<typeof buildProcedureFilter>[0] => ({ procedures, procedureRules })

describe('cuándo no hay filtro', () => {
  it('visita sin reglas devuelve null: la pantalla muestra la lista completa como siempre', () => {
    expect(buildProcedureFilter(visita(['Laboratorio']), paciente(), DIA)).toBe(null)
    expect(buildProcedureFilter(visita(['Laboratorio'], []), paciente(), DIA)).toBe(null)
  })

  it('un procedimiento sin regla corresponde siempre, aunque no haya ningún dato cargado', () => {
    const view = buildProcedureFilter(
      visita(['Consulta', 'Mamografía'], [{ procedure: 'Mamografía', rule: { sex: ['masculino'] } }]),
      null,
      DIA,
    )
    expect(view?.corresponds).toEqual(['Consulta'])
  })
})

describe('los tres grupos', () => {
  it('sexo cargado distinto del pedido: no corresponde, con la regla en palabras', () => {
    const view = buildProcedureFilter(
      visita(['Mamografía'], [{ procedure: 'Mamografía', rule: { sex: ['masculino'], minAgeYears: 18, maxAgeYears: 65 } }]),
      paciente(),
      DIA,
    )
    expect(view?.notCorresponds).toEqual([{ procedure: 'Mamografía', reason: 'solo sexo masculino · de 18 a 65 años' }])
  })

  it('la rama cargada decide cuando la regla la usa', () => {
    const reglas = [{ procedure: 'Farmacocinética', rule: { arms: ['Experimental'] } }]
    expect(
      buildProcedureFilter(visita(['Farmacocinética'], reglas), paciente({ arm: 'Experimental' }), DIA)?.corresponds,
    ).toEqual(['Farmacocinética'])
    expect(
      buildProcedureFilter(visita(['Farmacocinética'], reglas), paciente({ arm: 'Control' }), DIA)?.notCorresponds,
    ).toEqual([{ procedure: 'Farmacocinética', reason: 'rama Experimental' }])
  })

  it('mantiene el orden de la visita dentro de cada grupo', () => {
    const view = buildProcedureFilter(
      visita(['Consulta', 'Mamografía', 'Analítica', 'Biopsia'], [
        { procedure: 'Mamografía', rule: { sex: ['masculino'] } },
        { procedure: 'Analítica', rule: { minAgeYears: 18 } },
      ]),
      paciente({ birth: null }),
      DIA,
    )
    expect(view?.corresponds).toEqual(['Consulta', 'Biopsia'])
    expect(view?.needsReview.map((n) => n.procedure)).toEqual(['Analítica'])
    expect(view?.notCorresponds.map((n) => n.procedure)).toEqual(['Mamografía'])
  })
})

describe('dato faltante: a revisar, nunca «no corresponde»', () => {
  it('falta solo la edad que la regla usa', () => {
    const view = buildProcedureFilter(
      visita(['Analítica'], [{ procedure: 'Analítica', rule: { minAgeYears: 18 } }]),
      paciente({ birth: null }),
      DIA,
    )
    expect(view?.needsReview).toEqual([{ procedure: 'Analítica', missing: ['birth'], missingLabel: 'edad' }])
    expect(view?.notCorresponds).toEqual([])
  })

  it('sin ningún dato, lo que falta se lista junto: «sexo/edad»', () => {
    const view = buildProcedureFilter(
      visita(['Analítica'], [{ procedure: 'Analítica', rule: { sex: ['femenino'], minAgeYears: 18 } }]),
      null,
      DIA,
    )
    expect(view?.needsReview).toEqual([{ procedure: 'Analítica', missing: ['sex', 'birth'], missingLabel: 'sexo/edad' }])
  })

  it('falta la rama: «rama»', () => {
    const view = buildProcedureFilter(visita(['Farmacocinética'], [{ procedure: 'Farmacocinética', rule: { arms: ['A'] } }]), paciente(), DIA)
    expect(view?.needsReview).toEqual([{ procedure: 'Farmacocinética', missing: ['arm'], missingLabel: 'rama' }])
  })

  it('«sin_dato» cargado a propósito sigue sin permitir decidir', () => {
    const view = buildProcedureFilter(
      visita(['Mamografía'], [{ procedure: 'Mamografía', rule: { sex: ['masculino'] } }]),
      paciente({ sex: 'sin_dato' }),
      DIA,
    )
    expect(view?.needsReview).toEqual([{ procedure: 'Mamografía', missing: ['sex'], missingLabel: 'sexo' }])
  })

  it('un mes de nacimiento mal cargado se trata como dato faltante, no como edad cero', () => {
    const view = buildProcedureFilter(
      visita(['Analítica'], [{ procedure: 'Analítica', rule: { minAgeYears: 18 } }]),
      paciente({ birth: '03/1990' }),
      DIA,
    )
    expect(view?.needsReview[0]?.missing).toEqual(['birth'])
  })
})

describe('la edad se evalúa a la fecha de la visita', () => {
  // Nacimiento 1990-12: con la convención día-1 (D-P2) cumple 36 el 1/12/2026.
  it('el mismo paciente cruza el límite según la fecha que se le pase', () => {
    const reglas = [{ procedure: 'Analítica', rule: { minAgeYears: 36 } }]
    const antes = buildProcedureFilter(visita(['Analítica'], reglas), paciente({ birth: '1990-12' }), new Date('2026-11-30T12:00:00.000Z'))
    const despues = buildProcedureFilter(visita(['Analítica'], reglas), paciente({ birth: '1990-12' }), new Date('2026-12-01T12:00:00.000Z'))
    expect(antes?.notCorresponds.map((n) => n.procedure)).toEqual(['Analítica'])
    expect(despues?.corresponds).toEqual(['Analítica'])
  })
})
