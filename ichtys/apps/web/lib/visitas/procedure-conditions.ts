import type { StudyVisit } from '@ichtys/ingestion'

type Condition = NonNullable<StudyVisit['procedureConditions']>[number]

/** Una línea por condición: «procedimiento = condición». */
export function conditionsToText(conditions: StudyVisit['procedureConditions']): string {
  return (conditions ?? []).map((c) => `${c.procedure} = ${c.condition}`).join('\n')
}

/**
 * Lee el texto escrito a mano. Solo valen las líneas cuyo procedimiento figura en la visita (sin importar
 * mayúsculas): una condición para un procedimiento que no existe se rechaza, no se guarda en silencio.
 */
export function parseConditions(
  text: string,
  procedures: readonly string[],
): { ok: true; conditions: Condition[] } | { ok: false; error: string } {
  const byLower = new Map(procedures.map((p) => [p.toLowerCase(), p]))
  const conditions: Condition[] = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const cut = line.indexOf('=')
    const name = cut < 0 ? '' : line.slice(0, cut).trim()
    const condition = cut < 0 ? '' : line.slice(cut + 1).trim()
    if (!name || !condition) return { ok: false, error: `Escribí cada condición como «procedimiento = condición». Línea: «${line.slice(0, 60)}».` }
    const procedure = byLower.get(name.toLowerCase())
    if (!procedure) return { ok: false, error: `«${name.slice(0, 60)}» no es un procedimiento de esta visita.` }
    if (condition.length > 300) return { ok: false, error: 'Cada condición admite hasta 300 caracteres.' }
    conditions.push({ procedure, condition })
  }
  return { ok: true, conditions }
}

/** La condición de cada procedimiento, en el mismo orden que `procedures` (null si no tiene). */
export function conditionFor(visit: Pick<StudyVisit, 'procedures' | 'procedureConditions'>): (string | null)[] {
  const byProcedure = new Map((visit.procedureConditions ?? []).map((c) => [c.procedure, c.condition]))
  return visit.procedures.map((p) => byProcedure.get(p) ?? null)
}
