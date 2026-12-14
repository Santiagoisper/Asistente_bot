// Hoja del paquete, no el barrel: este módulo se importa desde componentes
// 'use client' y el barrel (pipeline.ts) arrastra parser.ts → pdf-parse →
// 'fs' al bundle del navegador (build de Next: «Can't resolve 'fs'»).
import type { ProcedureRule, ProcedureSexValue, StudyVisit } from '@ichtys/ingestion/study-spec'
import { MAX_SPEC_AGE_YEARS, procedureSexValues } from '@ichtys/ingestion/study-spec'

/**
 * procedure-rule.ts — evaluación de la regla estructurada de un procedimiento
 * (parte B2 de Visitas, doc de decisiones
 * datos-paciente-filtro-procedimientos.md §4).
 *
 * Función pura, sin DB ni fechas del sistema: la fecha es parte de la entrada
 * (la de la visita, nunca «hoy»). Tres estados siempre separados — un dato
 * del paciente que falta nunca es un «no corresponde»: manda a revisar con la
 * lista de lo que falta cargar.
 */

/** Estado de un procedimiento para un sujeto (doc §4). */
export type ProcedureRuleStatus = 'corresponds' | 'not_corresponds' | 'needs_review'

/** Datos del paciente que una regla usa y no están cargados. */
export type MissingSubjectAttribute = 'sex' | 'birth' | 'arm'

export type ProcedureRuleResult = {
  status: ProcedureRuleStatus
  /** Qué falta cargar para poder decidir (vacío salvo en `needs_review`). */
  missing: MissingSubjectAttribute[]
}

/**
 * Atributos del sujeto para evaluar reglas: interfaz propia mínima (la tabla
 * `subject_attributes` es otro PR). El llamador la arma del descifrado de a
 * un sujeto por vez, en el servidor; estos datos no salen al modelo.
 */
export interface SubjectAttributes {
  /** Fecha a la que se evalúa: la de la visita (doc §4), nunca «hoy». */
  asOf: Date
  /** Lista cerrada femenino / masculino / otro. `undefined` = sin dato. */
  sex?: ProcedureSexValue
  /** Mes de nacimiento (1-12). `undefined` = sin dato. */
  birthMonth?: number
  /** Año de nacimiento. `undefined` = sin dato. */
  birthYear?: number
  /** Rama de procedimientos (una etiqueta de `spec.arms`). `undefined` = sin dato. */
  arm?: string
}

/**
 * Edad en años cumplidos a `asOf`, a partir de mes y año de nacimiento (D-P2:
 * sin el día exacto). Convención: el año se cumple el día 1 del mes de
 * nacimiento — sin el día es la única regla determinística; a mitad del mes
 * de nacimiento puede diferir en 1 del valor real, y esa granularidad es la
 * que aceptó Santiago en D-P2. Si el nacimiento es posterior a `asOf` (dato
 * mal cargado), devuelve un número negativo: la evaluación lo trata como
 * cualquier otra edad y las pruebas lo fijan.
 */
export function ageInYearsAt(birthMonth: number, birthYear: number, asOf: Date): number {
  return asOf.getFullYear() - birthYear - (asOf.getMonth() + 1 < birthMonth ? 1 : 0)
}

function notCorresponds(): ProcedureRuleResult {
  return { status: 'not_corresponds', missing: [] }
}

/**
 * Evalúa una regla contra los atributos del sujeto.
 *
 * - Sin regla (null/undefined): corresponde — el procedimiento se comporta
 *   como hoy (doc §4).
 * - Falta algún dato que esta regla usa: `needs_review` con la lista, aunque
 *   otro campo ya falle: el «no corresponde» exige todos los datos cargados.
 * - Con todos los datos cargados: `not_corresponds` si algún campo no cumple,
 *   `corresponds` si cumple todos.
 */
export function evaluateProcedureRule(
  rule: ProcedureRule | null | undefined,
  subject: SubjectAttributes,
): ProcedureRuleResult {
  if (!rule) return { status: 'corresponds', missing: [] }

  const missing: MissingSubjectAttribute[] = []
  const usesAge = rule.minAgeYears !== undefined || rule.maxAgeYears !== undefined

  if (rule.sex !== undefined && subject.sex === undefined) missing.push('sex')
  if (usesAge && (subject.birthMonth === undefined || subject.birthYear === undefined)) missing.push('birth')
  if (rule.arms !== undefined && subject.arm === undefined) missing.push('arm')
  if (missing.length > 0) return { status: 'needs_review', missing }

  if (rule.sex !== undefined && subject.sex !== undefined && !rule.sex.includes(subject.sex)) {
    return notCorresponds()
  }

  if (usesAge && subject.birthMonth !== undefined && subject.birthYear !== undefined) {
    const age = ageInYearsAt(subject.birthMonth, subject.birthYear, subject.asOf)
    if (rule.minAgeYears !== undefined && age < rule.minAgeYears) return notCorresponds()
    if (rule.maxAgeYears !== undefined && age > rule.maxAgeYears) return notCorresponds()
  }

  if (rule.arms !== undefined && subject.arm !== undefined && !rule.arms.includes(subject.arm)) {
    return notCorresponds()
  }

  return { status: 'corresponds', missing: [] }
}

/** La regla de cada procedimiento, en el mismo orden que `visit.procedures` (null si no tiene). */
export function procedureRuleFor(
  visit: Pick<StudyVisit, 'procedures' | 'procedureRules'>,
): (ProcedureRule | null)[] {
  const byProcedure = new Map((visit.procedureRules ?? []).map((e) => [e.procedure, e.rule]))
  return visit.procedures.map((p) => byProcedure.get(p) ?? null)
}

const SEX_LABELS: Record<ProcedureSexValue, string> = {
  femenino: 'solo sexo femenino',
  masculino: 'solo sexo masculino',
  otro: 'solo sexo otro',
}

/** La regla en palabras cortas, para tooltips y chips («solo mujeres · 18 a 65 años · rama B»). */
export function describeProcedureRule(rule: ProcedureRule): string {
  const parts: string[] = []
  if (rule.sex !== undefined) {
    parts.push(
      rule.sex.length === procedureSexValues.length
        ? 'cualquier sexo'
        : rule.sex.map((s) => SEX_LABELS[s]).join(' o '),
    )
  }
  if (rule.minAgeYears !== undefined && rule.maxAgeYears !== undefined) {
    parts.push(`de ${rule.minAgeYears} a ${rule.maxAgeYears} años`)
  } else if (rule.minAgeYears !== undefined) {
    parts.push(`desde ${rule.minAgeYears} años`)
  } else if (rule.maxAgeYears !== undefined) {
    parts.push(`hasta ${rule.maxAgeYears} años`)
  }
  if (rule.arms !== undefined) parts.push(`rama ${rule.arms.join(' o ')}`)
  return parts.join(' · ')
}

// ---------------------------------------------------------------------------
// Formulario del revisor del cronograma (spec-review.tsx): la regla se carga
// con desplegables, sin texto libre. Estos tipos/parse son la frontera entre
// el estado del formulario (todo string, porque viene de <select>) y el JSON
// del spec.
// ---------------------------------------------------------------------------

/** Estado de una regla en el formulario: valores crudos de los desplegables. */
export interface RuleFormDraft {
  procedure: string
  /** Valores de `procedureSexValues` seleccionados («» no existe: sin selección = no restringe). */
  sex: string[]
  /** '' = sin límite. */
  minAgeYears: string
  /** '' = sin límite. */
  maxAgeYears: string
  /** Etiquetas de `spec.arms` seleccionadas. */
  arms: string[]
}

export function emptyRuleFormDraft(): RuleFormDraft {
  return { procedure: '', sex: [], minAgeYears: '', maxAgeYears: '', arms: [] }
}

/** Las reglas guardadas de una visita, como estado del formulario. */
export function ruleDraftsFrom(visit: Pick<StudyVisit, 'procedureRules'>): RuleFormDraft[] {
  return (visit.procedureRules ?? []).map((e) => ({
    procedure: e.procedure,
    sex: [...(e.rule.sex ?? [])],
    minAgeYears: e.rule.minAgeYears !== undefined ? String(e.rule.minAgeYears) : '',
    maxAgeYears: e.rule.maxAgeYears !== undefined ? String(e.rule.maxAgeYears) : '',
    arms: [...(e.rule.arms ?? [])],
  }))
}

function parseAge(value: string, label: string): { ok: true; age: number } | { ok: false; error: string } {
  const age = Number(value)
  if (!Number.isInteger(age) || age < 0 || age > MAX_SPEC_AGE_YEARS) {
    return { ok: false, error: `${label} debe ser un número entero entre 0 y ${MAX_SPEC_AGE_YEARS}.` }
  }
  return { ok: true, age }
}

/**
 * Valida y convierte las reglas del formulario a la forma del spec, igual que
 * `parseConditions` hace con el texto: un procedimiento que no es de la
 * visita, o una rama no declarada, se rechazan con mensaje — nunca se guarda
 * en silencio.
 */
export function parseProcedureRules(
  drafts: RuleFormDraft[],
  procedures: readonly string[],
  availableArms: readonly string[],
): { ok: true; procedureRules: NonNullable<StudyVisit['procedureRules']> } | { ok: false; error: string } {
  const known = new Set(procedures)
  const arms = new Set(availableArms)
  const seen = new Set<string>()
  const procedureRules: NonNullable<StudyVisit['procedureRules']> = []

  for (const draft of drafts) {
    const procedure = draft.procedure.trim()
    if (!known.has(procedure)) {
      return { ok: false, error: `«${procedure.slice(0, 60)}» no es un procedimiento de esta visita.` }
    }
    if (seen.has(procedure)) {
      return { ok: false, error: `Hay más de una regla para «${procedure.slice(0, 60)}».` }
    }
    seen.add(procedure)

    const rule: ProcedureRule = {}
    if (draft.sex.length > 0) {
      for (const value of draft.sex) {
        if (!(procedureSexValues as readonly string[]).includes(value)) {
          return { ok: false, error: `«${value.slice(0, 60)}» no es un sexo de la lista.` }
        }
      }
      rule.sex = draft.sex as ProcedureRule['sex']
    }
    if (draft.arms.length > 0) {
      for (const arm of draft.arms) {
        if (!arms.has(arm)) {
          return { ok: false, error: `La rama «${arm.slice(0, 60)}» no está declarada en las ramas del protocolo.` }
        }
      }
      rule.arms = [...draft.arms]
    }
    if (draft.minAgeYears !== '') {
      const parsed = parseAge(draft.minAgeYears, 'La edad mínima')
      if (!parsed.ok) return { ok: false, error: parsed.error }
      rule.minAgeYears = parsed.age
    }
    if (draft.maxAgeYears !== '') {
      const parsed = parseAge(draft.maxAgeYears, 'La edad máxima')
      if (!parsed.ok) return { ok: false, error: parsed.error }
      rule.maxAgeYears = parsed.age
    }
    if (
      rule.sex === undefined &&
      rule.arms === undefined &&
      rule.minAgeYears === undefined &&
      rule.maxAgeYears === undefined
    ) {
      return { ok: false, error: `La regla de «${procedure.slice(0, 60)}» necesita al menos un campo: sexo, edad o rama.` }
    }
    if (rule.minAgeYears !== undefined && rule.maxAgeYears !== undefined && rule.minAgeYears > rule.maxAgeYears) {
      return { ok: false, error: `En «${procedure.slice(0, 60)}» la edad mínima no puede superar la máxima.` }
    }

    procedureRules.push({ procedure, rule })
  }

  return { ok: true, procedureRules }
}
