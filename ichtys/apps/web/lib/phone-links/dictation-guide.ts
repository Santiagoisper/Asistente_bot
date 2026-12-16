import { peekPhoneLinkByTokenHash } from './store'
import { hashPhoneLinkToken, parsePhoneLinkToken } from './tokens'
import { getCurrentAttributes } from '../subjects/subject-attributes-service'
import { buildProcedureFilter, type FilterSubjectAttributes } from '../visitas/procedure-filter'
import { loadVisitSchedule } from '../visitas/schedule'
import { computeVisitProgress, normalizeVisitName } from '../visitas/visit-progress'
import { listSubjectVisits } from '../visitas/visit-store'

/**
 * Guía de preguntas de la pantalla del teléfono (dictado con pausas). Reutiliza el filtro de
 * procedimientos por paciente de la ficha (#315) sobre la visita pendiente que toca: salen los
 * ítems que le corresponden y los que están a revisar con lo que falta cargar; «no corresponde»
 * queda fuera (igual plegado que en la ficha). Todo pasa por el servidor: de los datos del
 * sujeto descifrados no sale nada a la pantalla — solo nombres de procedimientos.
 *
 * `null` = no se pudo armar (token sin link, sin spec, error): la guía es un acompañamiento del
 * dictado, nunca un bloqueo — el micrófono funciona igual (dato faltante ≠ «no hay guía» falso:
 * la pantalla avisa que no pudo cargarla).
 */

export interface DictationGuideItem {
  /** Nombre del procedimiento: es el id estable dentro de una visita. */
  id: string
  procedure: string
  /** Nota cuando falta cargar un dato para decidir («sexo/edad»); null si corresponde. */
  note: string | null
}

export interface DictationGuide {
  visitName: string
  items: DictationGuideItem[]
}

export async function loadDictationGuide(token: string): Promise<DictationGuide | null> {
  const raw = parsePhoneLinkToken(token)
  if (raw === null) return null
  try {
    const link = await peekPhoneLinkByTokenHash(hashPhoneLinkToken(raw))
    if (!link || link.purpose !== 'mic' || link.expiresAt.getTime() <= Date.now()) return null
    const scope = { orgId: link.organizationId, studyId: link.studyId, subjectId: link.subjectId }
    const [{ sheet, rulesByName }, history] = await Promise.all([loadVisitSchedule(scope.orgId, scope.studyId), listSubjectVisits(scope)])
    const next = computeVisitProgress(sheet, history).find((row) => row.state === 'pending')
    if (!next) return null
    // Mismo trato que el route de visitas: sin atributos cargados, toda regla va a «a revisar».
    let attributes: FilterSubjectAttributes | null = null
    try {
      attributes = await getCurrentAttributes(scope)
    } catch {
      attributes = null
    }
    const filter = buildProcedureFilter(
      { procedures: next.visit.procedures, procedureRules: rulesByName.get(normalizeVisitName(next.visit.name)) },
      attributes,
      new Date(),
    )
    const items: DictationGuideItem[] = filter
      ? [
          ...filter.corresponds.map((procedure): DictationGuideItem => ({ id: procedure, procedure, note: null })),
          ...filter.needsReview.map((entry): DictationGuideItem => ({
            id: entry.procedure,
            procedure: entry.procedure,
            note: `Falta cargar ${entry.missingLabel} para decidir.`,
          })),
        ]
      : // Visita sin reglas: la lista completa, como la muestra la ficha.
        next.visit.procedures.map((procedure): DictationGuideItem => ({ id: procedure, procedure, note: null }))
    return { visitName: next.visit.name, items }
  } catch {
    return null
  }
}
