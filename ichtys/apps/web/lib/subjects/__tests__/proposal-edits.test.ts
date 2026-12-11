import { describe, expect, it } from 'vitest'
import type { PendingProfileProposal } from '@ichtys/clinical'
import { applyProposalEdits, ProposalEditError, proposalEditsSchema } from '../proposal-edits'

const proposal = (): PendingProfileProposal => ({
  requiresHumanReview: true,
  evolutionId: '11111111-1111-4111-8111-111111111111',
  extractedAt: '2026-12-11T00:00:00.000Z',
  facts: {
    ageYears: 38,
    labs: [],
    conditions: [],
    medications: [
      { name: 'metformina', dose: '850 mg', frequency: 'cada 12 horas' },
      { name: 'profeno', dose: '80 mg' },
    ],
  },
  fieldConfidence: { medications: { metformina: 'high', profeno: 'medium' } },
  generatedBy: null,
})

describe('correcciones de una propuesta antes de aceptarla', () => {
  it('corrige «profeno» por «Ibuprofeno» y conserva dosis y confianza', () => {
    const { proposal: out, changed } = applyProposalEdits(proposal(), { medications: [{ from: 'profeno', to: 'Ibuprofeno' }] })
    expect(changed).toBe(1)
    expect(out.facts.medications.map((m) => m.name)).toEqual(['metformina', 'Ibuprofeno'])
    expect(out.facts.medications[1]!.dose).toBe('80 mg')
    expect(out.fieldConfidence.medications).toEqual({ metformina: 'high', ibuprofeno: 'medium' })
  })
  it('no toca lo que no se corrigió, ni el resto de los datos', () => {
    const { proposal: out } = applyProposalEdits(proposal(), { medications: [{ from: 'profeno', to: 'Ibuprofeno' }] })
    expect(out.facts.ageYears).toBe(38)
    expect(out.facts.medications[0]).toEqual({ name: 'metformina', dose: '850 mg', frequency: 'cada 12 horas' })
  })
  it('un nombre igual al leído no cuenta como cambio y devuelve la misma propuesta', () => {
    const original = proposal()
    const result = applyProposalEdits(original, { medications: [{ from: 'profeno', to: 'profeno' }] })
    expect(result.changed).toBe(0)
    expect(result.proposal).toBe(original)
  })
  it('un medicamento que la propuesta no tiene es un error, no se acepta a ciegas', () => {
    expect(() => applyProposalEdits(proposal(), { medications: [{ from: 'actril', to: 'X' }] })).toThrow(ProposalEditError)
  })
  it('el cuerpo rechaza campos de más, nombres vacíos y listas enormes', () => {
    expect(proposalEditsSchema.safeParse({ medications: [{ from: 'a', to: 'b', dose: '1' }] }).success).toBe(false)
    expect(proposalEditsSchema.safeParse({ medications: [{ from: 'a', to: '  ' }] }).success).toBe(false)
    expect(proposalEditsSchema.safeParse({ medications: [], labs: [] }).success).toBe(false)
    expect(proposalEditsSchema.safeParse({ medications: Array.from({ length: 31 }, () => ({ from: 'a', to: 'b' })) }).success).toBe(false)
  })
})
