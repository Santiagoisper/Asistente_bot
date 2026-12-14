import type { ProcedureSexValue, StudyVisit } from '@ichtys/ingestion/study-spec'
import type { SubjectSex } from '../subjects/subject-attributes-ui'
import { describeProcedureRule, evaluateProcedureRule, type MissingSubjectAttribute, type SubjectAttributes } from './procedure-rule'

/**
 * procedure-filter.ts — la lista de procedimientos de una visita, clasificada para UN paciente (parte B3,
 * doc de decisiones datos-paciente-filtro-procedimientos.md §4).
 *
 * Corre en el servidor: los datos del sujeto se descifran de a un sujeto por vez y de acá sale una vista
 * sin datos personales — solo nombres de procedimientos, qué falta cargar y por qué algo no corresponde.
 * Tres grupos siempre separados; «no corresponde» exige todos los datos que la regla usa, cargados.
 */

/** Qué falta cargar, en palabras para el aviso («sexo/edad»). */
export const MISSING_LABELS: Record<MissingSubjectAttribute, string> = {
  sex: 'sexo',
  birth: 'edad',
  arm: 'rama',
}

export interface ProcedureFilterView {
  /** Los que le corresponden al paciente (con o sin regla). */
  corresponds: string[]
  /** A revisar: falta algún dato que la regla usa. Nunca se esconden. */
  needsReview: { procedure: string; missing: MissingSubjectAttribute[]; missingLabel: string }[]
  /** No corresponden: plegados en pantalla, con el motivo para poder corregir un dato mal cargado. */
  notCorresponds: { procedure: string; reason: string }[]
}

/** Lo que B1 guarda del sujeto (`null` en cada dato = no cargado). */
export interface FilterSubjectAttributes {
  sex: SubjectSex | null
  /** «AAAA-MM». */
  birth: string | null
  arm: string | null
}

/** «sin_dato» cargado a propósito sigue siendo un dato que no permite decidir: la regla va a revisar. */
function sexForRule(sex: SubjectSex | null): ProcedureSexValue | undefined {
  return sex === 'femenino' || sex === 'masculino' || sex === 'otro' ? sex : undefined
}

function birthForRule(birth: string | null): { birthMonth?: number; birthYear?: number } {
  const match = birth !== null ? /^(\d{4})-(\d{2})$/.exec(birth) : null
  return match ? { birthMonth: Number(match[2]), birthYear: Number(match[1]) } : {}
}

/**
 * Clasifica los procedimientos de una visita para un paciente, a la fecha de la visita (hecha: el día real;
 * pendiente: hoy, que es lo único que hay). `null` si la visita no tiene reglas: la pantalla muestra la
 * lista completa como siempre.
 */
export function buildProcedureFilter(
  visit: Pick<StudyVisit, 'procedures' | 'procedureRules'>,
  attributes: FilterSubjectAttributes | null,
  asOf: Date,
): ProcedureFilterView | null {
  if (!visit.procedureRules || visit.procedureRules.length === 0) return null

  const subject: SubjectAttributes = {
    asOf,
    sex: sexForRule(attributes?.sex ?? null),
    ...birthForRule(attributes?.birth ?? null),
    arm: attributes?.arm ?? undefined,
  }
  const rulesByProcedure = new Map(visit.procedureRules.map((entry) => [entry.procedure, entry.rule]))

  const view: ProcedureFilterView = { corresponds: [], needsReview: [], notCorresponds: [] }
  for (const procedure of visit.procedures) {
    const rule = rulesByProcedure.get(procedure)
    const result = evaluateProcedureRule(rule, subject)
    if (result.status === 'corresponds') {
      view.corresponds.push(procedure)
    } else if (result.status === 'needs_review') {
      view.needsReview.push({
        procedure,
        missing: result.missing,
        missingLabel: result.missing.map((m) => MISSING_LABELS[m]).join('/'),
      })
    } else {
      view.notCorresponds.push({ procedure, reason: describeProcedureRule(rule!) })
    }
  }
  return view
}
