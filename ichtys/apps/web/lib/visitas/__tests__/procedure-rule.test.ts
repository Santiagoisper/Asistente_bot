/**
 * evaluateProcedureRule — la función pura de la parte B2 de Visitas (doc de
 * decisiones datos-paciente-filtro-procedimientos.md §4).
 *
 * Los tres estados están SIEMPRE separados: un dato del paciente que falta
 * nunca es un «no corresponde» — manda a revisar con la lista de lo que hay
 * que cargar. La edad se calcula a la fecha de la visita (D-P2: mes y año de
 * nacimiento, convención día 1 del mes).
 */
import { describe, expect, it } from 'vitest'
import type { ProcedureRule, StudyVisit } from '@ichtys/ingestion/study-spec'
import {
  ageInYearsAt,
  describeProcedureRule,
  emptyRuleFormDraft,
  evaluateProcedureRule,
  parseProcedureRules,
  procedureRuleFor,
  ruleDraftsFrom,
  type SubjectAttributes,
} from '../procedure-rule'

/** 10 de junio de 2026 — fecha de visita fija: nunca «hoy». */
const AS_OF = new Date(2026, 5, 10)

function subject(overrides: Partial<SubjectAttributes> = {}): SubjectAttributes {
  return { asOf: AS_OF, sex: 'femenino', birthMonth: 5, birthYear: 1990, arm: 'A', ...overrides }
}

describe('ageInYearsAt — convención día 1 del mes (D-P2)', () => {
  it('el año se cumple al comenzar el mes de nacimiento', () => {
    expect(ageInYearsAt(5, 1990, new Date(2026, 4, 1))).toBe(36) // mayo 2026: recién cumple
    expect(ageInYearsAt(5, 1990, new Date(2026, 3, 30))).toBe(35) // abril 2026: falta un mes
  })

  it('mes posterior al de nacimiento, mismo año', () => {
    expect(ageInYearsAt(5, 1990, new Date(2026, 5, 10))).toBe(36)
    expect(ageInYearsAt(12, 1990, new Date(2026, 0, 20))).toBe(35)
  })

  it('nacimiento posterior a la visita (dato mal cargado) da edad negativa', () => {
    expect(ageInYearsAt(1, 2030, new Date(2026, 5, 10))).toBe(-4)
  })
})

describe('evaluateProcedureRule — tres estados separados', () => {
  it('sin regla corresponde: el procedimiento se comporta como hoy', () => {
    expect(evaluateProcedureRule(null, subject())).toEqual({ status: 'corresponds', missing: [] })
    expect(evaluateProcedureRule(undefined, subject())).toEqual({ status: 'corresponds', missing: [] })
  })

  it('regla cumplida con datos cargados corresponde', () => {
    const rule: ProcedureRule = { sex: ['femenino'], minAgeYears: 18, maxAgeYears: 65, arms: ['A'] }
    expect(evaluateProcedureRule(rule, subject())).toEqual({ status: 'corresponds', missing: [] })
  })

  it('sexo que no corresponde, con el dato cargado', () => {
    expect(evaluateProcedureRule({ sex: ['masculino'] }, subject())).toEqual({ status: 'not_corresponds', missing: [] })
  })

  it('DATO AUSENTE NUNCA ES «NO»: falta sexo → a revisar pidiendo sexo', () => {
    const result = evaluateProcedureRule({ sex: ['femenino'] }, subject({ sex: undefined }))
    expect(result).toEqual({ status: 'needs_review', missing: ['sex'] })
  })

  it('falta la rama → a revisar pidiendo rama', () => {
    const result = evaluateProcedureRule({ arms: ['A'] }, subject({ arm: undefined }))
    expect(result).toEqual({ status: 'needs_review', missing: ['arm'] })
  })

  it('falta el mes O el año de nacimiento → a revisar pidiendo nacimiento', () => {
    expect(evaluateProcedureRule({ minAgeYears: 18 }, subject({ birthMonth: undefined })))
      .toEqual({ status: 'needs_review', missing: ['birth'] })
    expect(evaluateProcedureRule({ maxAgeYears: 65 }, subject({ birthYear: undefined })))
      .toEqual({ status: 'needs_review', missing: ['birth'] })
  })

  it('la regla solo pide los datos que usa: sin sexo en la regla, el sexo ausente no importa', () => {
    expect(evaluateProcedureRule({ minAgeYears: 18 }, subject({ sex: undefined, arm: undefined })))
      .toEqual({ status: 'corresponds', missing: [] })
  })

  it('un campo que ya falla no anticipa el «no» si otro dato falta', () => {
    // Sexo cargado que NO cumple, pero la regla también usa rama y falta.
    const result = evaluateProcedureRule({ sex: ['masculino'], arms: ['A'] }, subject({ arm: undefined }))
    expect(result).toEqual({ status: 'needs_review', missing: ['arm'] })
  })

  it('missing lista todo lo que falta, en orden estable', () => {
    const result = evaluateProcedureRule(
      { sex: ['femenino'], minAgeYears: 18, arms: ['A'] },
      subject({ sex: undefined, birthMonth: undefined, birthYear: undefined, arm: undefined }),
    )
    expect(result).toEqual({ status: 'needs_review', missing: ['sex', 'birth', 'arm'] })
  })
})

describe('evaluateProcedureRule — bordes de edad', () => {
  it('edad mínima: el límite cumple, un año menos no', () => {
    // Nacida junio 2008 → 18 el 10/06/2026 (convención día 1).
    expect(evaluateProcedureRule({ minAgeYears: 18 }, subject({ birthMonth: 6, birthYear: 2008 })))
      .toEqual({ status: 'corresponds', missing: [] })
    // Nacida julio 2008 → 17.
    expect(evaluateProcedureRule({ minAgeYears: 18 }, subject({ birthMonth: 7, birthYear: 2008 })))
      .toEqual({ status: 'not_corresponds', missing: [] })
  })

  it('edad máxima: el límite cumple, un año más no', () => {
    // Nacida junio 1961 → 65; junio 1960 → 66.
    expect(evaluateProcedureRule({ maxAgeYears: 65 }, subject({ birthMonth: 6, birthYear: 1961 })))
      .toEqual({ status: 'corresponds', missing: [] })
    expect(evaluateProcedureRule({ maxAgeYears: 65 }, subject({ birthMonth: 6, birthYear: 1960 })))
      .toEqual({ status: 'not_corresponds', missing: [] })
  })

  it('rango 18 a 65: dentro cumple, por fuera no', () => {
    const rule: ProcedureRule = { minAgeYears: 18, maxAgeYears: 65 }
    expect(evaluateProcedureRule(rule, subject({ birthMonth: 6, birthYear: 2008 })))
      .toEqual({ status: 'corresponds', missing: [] })
    expect(evaluateProcedureRule(rule, subject({ birthMonth: 6, birthYear: 1961 })))
      .toEqual({ status: 'corresponds', missing: [] })
    expect(evaluateProcedureRule(rule, subject({ birthMonth: 7, birthYear: 2008 })))
      .toEqual({ status: 'not_corresponds', missing: [] })
    expect(evaluateProcedureRule(rule, subject({ birthMonth: 6, birthYear: 1960 })))
      .toEqual({ status: 'not_corresponds', missing: [] })
  })

  it('edad mínima 0: una edad negativa (dato mal cargado) no corresponde', () => {
    expect(evaluateProcedureRule({ minAgeYears: 0 }, subject({ birthMonth: 1, birthYear: 2030 })))
      .toEqual({ status: 'not_corresponds', missing: [] })
  })

  it('la lista de sexos admite más de un valor', () => {
    expect(evaluateProcedureRule({ sex: ['masculino', 'otro'] }, subject({ sex: 'otro' })))
      .toEqual({ status: 'corresponds', missing: [] })
  })

  it('la lista de ramas admite más de un valor', () => {
    expect(evaluateProcedureRule({ arms: ['A', 'B'] }, subject({ arm: 'B' })))
      .toEqual({ status: 'corresponds', missing: [] })
    expect(evaluateProcedureRule({ arms: ['A', 'B'] }, subject({ arm: 'C' })))
      .toEqual({ status: 'not_corresponds', missing: [] })
  })
})

describe('procedureRuleFor — la regla por procedimiento', () => {
  const visit: Pick<StudyVisit, 'procedures' | 'procedureRules'> = {
    procedures: ['Analítica', 'Test de embarazo', 'ECG'],
    procedureRules: [{ procedure: 'Test de embarazo', rule: { sex: ['femenino'] } }],
  }

  it('devuelve la regla en el orden de los procedimientos (null si no tiene)', () => {
    const rules = procedureRuleFor(visit)
    expect(rules).toHaveLength(3)
    expect(rules[0]).toBeNull()
    expect(rules[1]).toEqual({ sex: ['femenino'] })
    expect(rules[2]).toBeNull()
  })

  it('sin reglas, todo null', () => {
    expect(procedureRuleFor({ procedures: ['ECG'], procedureRules: undefined })).toEqual([null])
  })
})

describe('describeProcedureRule — la regla en palabras', () => {
  it('arma la descripción por partes', () => {
    expect(describeProcedureRule({ sex: ['femenino'] })).toBe('solo sexo femenino')
    expect(describeProcedureRule({ minAgeYears: 18, maxAgeYears: 65 })).toBe('de 18 a 65 años')
    expect(describeProcedureRule({ minAgeYears: 18 })).toBe('desde 18 años')
    expect(describeProcedureRule({ maxAgeYears: 65 })).toBe('hasta 65 años')
    expect(describeProcedureRule({ arms: ['A', 'B'] })).toBe('rama A o B')
    expect(describeProcedureRule({ sex: ['femenino'], minAgeYears: 18, arms: ['A'] }))
      .toBe('solo sexo femenino · desde 18 años · rama A')
  })

  it('los tres sexos juntos no restringen', () => {
    expect(describeProcedureRule({ sex: ['femenino', 'masculino', 'otro'] })).toBe('cualquier sexo')
  })
})

describe('parseProcedureRules — del formulario al spec', () => {
  const procedures = ['Analítica', 'Test de embarazo']
  const arms = ['A', 'B']

  it('convierte reglas válidas y vacía la lista cuando no hay ninguna', () => {
    const parsed = parseProcedureRules(
      [
        { procedure: 'Test de embarazo', sex: ['femenino'], minAgeYears: '18', maxAgeYears: '', arms: [] },
        { procedure: 'Analítica', sex: [], minAgeYears: '', maxAgeYears: '65', arms: ['A'] },
      ],
      procedures,
      arms,
    )
    expect(parsed).toEqual({
      ok: true,
      procedureRules: [
        { procedure: 'Test de embarazo', rule: { sex: ['femenino'], minAgeYears: 18 } },
        { procedure: 'Analítica', rule: { maxAgeYears: 65, arms: ['A'] } },
      ],
    })
    expect(parseProcedureRules([], procedures, arms)).toEqual({ ok: true, procedureRules: [] })
  })

  it('rechaza un procedimiento que no es de la visita', () => {
    const parsed = parseProcedureRules(
      [{ ...emptyRuleFormDraft(), procedure: 'ECG', sex: ['otro'] }],
      procedures,
      arms,
    )
    expect(parsed.ok).toBe(false)
  })

  it('rechaza dos reglas para el mismo procedimiento', () => {
    const parsed = parseProcedureRules(
      [
        { ...emptyRuleFormDraft(), procedure: 'Analítica', sex: ['otro'] },
        { ...emptyRuleFormDraft(), procedure: 'Analítica', minAgeYears: '30' },
      ],
      procedures,
      arms,
    )
    expect(parsed.ok).toBe(false)
  })

  it('rechaza la regla sin ningún campo', () => {
    const parsed = parseProcedureRules([{ ...emptyRuleFormDraft(), procedure: 'Analítica' }], procedures, arms)
    expect(parsed.ok).toBe(false)
  })

  it('rechaza edad mínima mayor que la máxima y edades fuera de rango', () => {
    expect(
      parseProcedureRules(
        [{ ...emptyRuleFormDraft(), procedure: 'Analítica', minAgeYears: '65', maxAgeYears: '18' }],
        procedures,
        arms,
      ).ok,
    ).toBe(false)
    expect(
      parseProcedureRules([{ ...emptyRuleFormDraft(), procedure: 'Analítica', minAgeYears: '130' }], procedures, arms).ok,
    ).toBe(false)
  })

  it('rechaza una rama no declarada y un sexo fuera de la lista', () => {
    expect(
      parseProcedureRules([{ ...emptyRuleFormDraft(), procedure: 'Analítica', arms: ['C'] }], procedures, arms).ok,
    ).toBe(false)
    expect(
      parseProcedureRules([{ ...emptyRuleFormDraft(), procedure: 'Analítica', sex: ['mujer'] }], procedures, arms).ok,
    ).toBe(false)
  })
})

describe('ruleDraftsFrom — ida y vuelta con el formulario', () => {
  it('recupera las reglas guardadas como borrador y reparsea igual', () => {
    const visit: Pick<StudyVisit, 'procedures' | 'procedureRules'> = {
      procedures: ['Test de embarazo'],
      procedureRules: [{ procedure: 'Test de embarazo', rule: { sex: ['femenino'], minAgeYears: 18, arms: ['A'] } }],
    }
    const drafts = ruleDraftsFrom(visit)
    expect(drafts).toEqual([
      { procedure: 'Test de embarazo', sex: ['femenino'], minAgeYears: '18', maxAgeYears: '', arms: ['A'] },
    ])
    const parsed = parseProcedureRules(drafts, visit.procedures, ['A'])
    expect(parsed).toEqual({
      ok: true,
      procedureRules: visit.procedureRules,
    })
  })

  it('una visita sin reglas da una lista vacía', () => {
    expect(ruleDraftsFrom({ procedureRules: undefined })).toEqual([])
  })
})
