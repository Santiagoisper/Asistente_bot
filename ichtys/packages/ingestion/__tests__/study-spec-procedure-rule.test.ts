/**
 * Schema de la regla estructurada por procedimiento (parte B2 de Visitas).
 *
 * Cubre: la regla mínima válida por campo, los rechazos del doc de decisiones
 * (regla vacía, edad mínima > máxima), las cotas que exige el guardián de
 * apps/web (input-schemas-guard recorre este schema completo), la
 * consistencia regla ↔ ramas declaradas, la retrocompatibilidad de specs
 * viejos y que nada de esto viaja al modelo (extractedVisitSchema).
 */
import { describe, expect, it } from 'vitest'
import {
  MAX_SPEC_PROCEDURE_ARMS,
  MAX_SPEC_VISIT_LABEL_CHARS,
  extractedVisitSchema,
  procedureRuleSchema,
  studySpecSchema,
  type StudyVisit,
} from '../study-spec'

function visitWithRules(
  procedureRules: StudyVisit['procedureRules'],
): StudyVisit {
  return {
    name: 'Visita 1',
    label: null,
    day: 1,
    windowDays: null,
    windowBefore: null,
    windowAfter: null,
    procedures: ['Test de embarazo', 'Analítica'],
    procedureRules,
    sourcePages: [12],
    confidence: 'high',
  }
}

function baseSpec(visits: StudyVisit[], arms?: string[]) {
  return {
    identification: { protocolCode: null, title: null, phase: null, sourcePages: [] },
    inclusionCriteria: [],
    exclusionCriteria: [],
    endpoints: [],
    visits,
    ...(arms ? { arms } : {}),
  }
}

describe('procedureRuleSchema', () => {
  it('acepta la regla mínima válida por campo', () => {
    expect(procedureRuleSchema.safeParse({ sex: ['femenino'] }).success).toBe(true)
    expect(procedureRuleSchema.safeParse({ minAgeYears: 18 }).success).toBe(true)
    expect(procedureRuleSchema.safeParse({ maxAgeYears: 65 }).success).toBe(true)
    expect(procedureRuleSchema.safeParse({ arms: ['B'] }).success).toBe(true)
  })

  it('acepta una regla combinada', () => {
    const rule = { sex: ['femenino'], minAgeYears: 18, maxAgeYears: 65, arms: ['Con farmacocinética'] }
    expect(procedureRuleSchema.safeParse(rule).success).toBe(true)
  })

  it('rechaza la regla vacía: sin campos no filtra nada y confunde', () => {
    expect(procedureRuleSchema.safeParse({}).success).toBe(false)
  })

  it('rechaza edad mínima mayor que la máxima', () => {
    expect(procedureRuleSchema.safeParse({ minAgeYears: 65, maxAgeYears: 18 }).success).toBe(false)
  })

  it('rechaza listas vacías y valores fuera de la lista cerrada', () => {
    expect(procedureRuleSchema.safeParse({ sex: [] }).success).toBe(false)
    expect(procedureRuleSchema.safeParse({ sex: ['mujer'] }).success).toBe(false)
    expect(procedureRuleSchema.safeParse({ arms: [] }).success).toBe(false)
  })

  it('rechaza edades fuera de rango o no enteras', () => {
    expect(procedureRuleSchema.safeParse({ minAgeYears: -1 }).success).toBe(false)
    expect(procedureRuleSchema.safeParse({ maxAgeYears: 121 }).success).toBe(false)
    expect(procedureRuleSchema.safeParse({ minAgeYears: 18.5 }).success).toBe(false)
  })

  it('rechaza una etiqueta de rama que excede la cota de longitud', () => {
    expect(
      procedureRuleSchema.safeParse({ arms: ['x'.repeat(MAX_SPEC_VISIT_LABEL_CHARS + 1)] }).success,
    ).toBe(false)
  })

  it('rechaza más ramas que la cota del spec', () => {
    const arms = Array.from({ length: MAX_SPEC_PROCEDURE_ARMS + 1 }, (_, i) => `Rama ${i + 1}`)
    expect(procedureRuleSchema.safeParse({ arms }).success).toBe(false)
  })
})

describe('studySpecSchema — procedureRules y arms', () => {
  it('acepta una visita con reglas y un spec con ramas declaradas', () => {
    const spec = baseSpec(
      [visitWithRules([{ procedure: 'Test de embarazo', rule: { sex: ['femenino'], minAgeYears: 18 } }])],
      ['Con farmacocinética', 'Sin farmacocinética'],
    )
    const parsed = studySpecSchema.safeParse(spec)
    expect(parsed.success).toBe(true)
  })

  it('rechaza una regla que usa una rama no declarada (consistencia entre niveles)', () => {
    const spec = baseSpec([
      visitWithRules([{ procedure: 'Farmacocinética', rule: { arms: ['Rama fantasma'] } }]),
    ])
    const parsed = studySpecSchema.safeParse(spec)
    expect(parsed.success).toBe(false)
    if (!parsed.success) {
      const paths = parsed.error.issues.map((i) => i.path.join('.'))
      expect(paths.some((p) => p.includes('procedureRules'))).toBe(true)
    }
  })

  it('rechaza reglas con rama si el spec no declara ninguna', () => {
    const spec = baseSpec([visitWithRules([{ procedure: 'Farmacocinética', rule: { arms: ['B'] } }])])
    expect(studySpecSchema.safeParse(spec).success).toBe(false)
  })

  it('los specs viejos (sin reglas ni ramas) siguen parseando', () => {
    const spec = baseSpec([visitWithRules(undefined)])
    const parsed = studySpecSchema.safeParse(spec)
    expect(parsed.success).toBe(true)
    if (parsed.success) {
      expect(parsed.data.arms).toBeUndefined()
      expect(parsed.data.visits[0]?.procedureRules).toBeUndefined()
    }
  })
})

describe('extractedVisitSchema — la regla no viaja al modelo', () => {
  it('descarta procedureRules y procedureConditions (lo humano no va al prompt)', () => {
    const parsed = extractedVisitSchema.safeParse(visitWithRules([
      { procedure: 'Test de embarazo', rule: { sex: ['femenino'] } },
    ]))
    expect(parsed.success).toBe(true)
    if (parsed.success) {
      expect('procedureRules' in parsed.data).toBe(false)
      expect('procedureConditions' in parsed.data).toBe(false)
    }
  })
})
