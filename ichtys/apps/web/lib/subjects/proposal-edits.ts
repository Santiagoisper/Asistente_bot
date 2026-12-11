import { z } from 'zod'
import type { PendingProfileProposal } from '@ichtys/clinical'

/**
 * Correcciones que una persona hace a una propuesta antes de aceptarla. Hoy solo el nombre de un
 * medicamento: es lo que el oído del transcriptor deforma («profeno» por «ibuprofeno»). Dosis,
 * cifras y condiciones no se editan acá: si están mal, se descarta y se corrige la evolución.
 */
export const proposalEditsSchema = z.object({
  medications: z
    .array(z.object({ from: z.string().trim().min(1).max(120), to: z.string().trim().min(1).max(120) }).strict())
    .max(30),
}).strict()

export type ProposalEdits = z.infer<typeof proposalEditsSchema>

export class ProposalEditError extends Error {
  constructor() {
    super('proposal edit: medication not in proposal')
    this.name = 'ProposalEditError'
  }
}

/**
 * Devuelve la propuesta con los nombres corregidos y cuántos cambió de verdad. Un `from` que no está
 * en la propuesta es un error (la pantalla y el servidor no ven lo mismo): no se acepta a ciegas.
 * La confianza de la lectura automática se mueve al nombre nuevo; no se sube porque una persona lo tocó.
 */
export function applyProposalEdits(
  proposal: PendingProfileProposal,
  edits: ProposalEdits,
): { proposal: PendingProfileProposal; changed: number } {
  let medications = proposal.facts.medications
  let confidence = { ...(proposal.fieldConfidence.medications ?? {}) }
  let changed = 0
  for (const edit of edits.medications) {
    const index = medications.findIndex((med) => med.name.toLowerCase() === edit.from.toLowerCase())
    if (index === -1) throw new ProposalEditError()
    if (medications[index]!.name === edit.to) continue
    const oldKey = medications[index]!.name.toLowerCase()
    medications = medications.map((med, i) => (i === index ? { ...med, name: edit.to } : med))
    const level = confidence[oldKey]
    if (level !== undefined) {
      const { [oldKey]: _old, ...rest } = confidence
      confidence = { ...rest, [edit.to.toLowerCase()]: level }
    }
    changed += 1
  }
  if (changed === 0) return { proposal, changed }
  return {
    proposal: {
      ...proposal,
      facts: { ...proposal.facts, medications },
      fieldConfidence: { ...proposal.fieldConfidence, medications: confidence },
    },
    changed,
  }
}
