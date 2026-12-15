import { describe, expect, it } from 'vitest'
import { assigneeLine, finalizeAssignmentFields, hasVisitDelegation, needsOverrideReason, OVERRIDE_REASON_TEXTS, type DelegationLite } from '../assignment'
import { createAgendaItemSchema } from '../agenda-schema'

const base: DelegationLite = { userId: 'u1', tasks: ['visitas', 'evolucion'], validFrom: '2026-01-01', validUntil: '2026-12-31' }
const DAY = '2026-11-16'

describe('delegación vigente para visitas', () => {
  it('vale si es de esa persona, incluye visitas y el día está dentro de la fecha', () => {
    expect(hasVisitDelegation([base], 'u1', DAY)).toBe(true)
  })
  it('no vale para otra persona, sin la tarea visitas, antes de empezar ni después de vencer', () => {
    expect(hasVisitDelegation([base], 'u2', DAY)).toBe(false)
    expect(hasVisitDelegation([{ ...base, tasks: ['evolucion'] }], 'u1', DAY)).toBe(false)
    expect(hasVisitDelegation([base], 'u1', '2025-12-31')).toBe(false)
    expect(hasVisitDelegation([base], 'u1', '2027-01-01')).toBe(false)
    expect(hasVisitDelegation([], 'u1', DAY)).toBe(false)
  })
  it('sin fecha de fin sigue vigente', () => {
    expect(hasVisitDelegation([{ ...base, validUntil: null }], 'u1', '2030-01-01')).toBe(true)
  })
})

describe('cuándo se pide el motivo', () => {
  it('solo en las visitas, solo si hay médico y no tiene delegación', () => {
    expect(needsOverrideReason('visit', [], 'u1', DAY)).toBe(true)
    expect(needsOverrideReason('visit', [base], 'u1', DAY)).toBe(false)
    expect(needsOverrideReason('visit', [], null, DAY)).toBe(false)
    expect(needsOverrideReason('visit', [], undefined, DAY)).toBe(false)
    for (const kind of ['lab', 'call', 'monitoring', 'other'] as const) expect(needsOverrideReason(kind, [], 'u1', DAY)).toBe(false)
  })
})

describe('texto del turno', () => {
  it('nombra al médico y, si hay motivo, lo aclara', () => {
    expect(assigneeLine(null, null)).toBeNull()
    expect(assigneeLine('Ana', null)).toBe('Médico: Ana')
    expect(assigneeLine('Ana', 'urgencia')).toBe(`Médico: Ana (sin delegación vigente: ${OVERRIDE_REASON_TEXTS.urgencia.toLowerCase()})`)
  })
})

describe('campos finales de asignación', () => {
  it('sin médico limpia el motivo', () => {
    expect(finalizeAssignmentFields({ kind: 'visit', delegations: [], assignedUserId: null, day: DAY })).toEqual({ assignedUserId: null, overrideReason: null })
  })
  it('sin delegación exige motivo; con delegación descarta un motivo de más', () => {
    expect(finalizeAssignmentFields({ kind: 'visit', delegations: [], assignedUserId: 'u1', day: DAY })).toEqual({ error: 'needs_override_reason' })
    expect(finalizeAssignmentFields({ kind: 'visit', delegations: [], assignedUserId: 'u1', day: DAY, overrideReason: 'urgencia' })).toEqual({ assignedUserId: 'u1', overrideReason: 'urgencia' })
    expect(finalizeAssignmentFields({ kind: 'visit', delegations: [base], assignedUserId: 'u1', day: DAY, overrideReason: 'urgencia' })).toEqual({ assignedUserId: 'u1', overrideReason: null })
  })
})

describe('turno nuevo con médico', () => {
  const valid = { subjectId: null, title: 'Visita 3', kind: 'visit', day: '2026-11-16', time: '09:30', durationMinutes: 30, notes: null }
  it('el médico y el motivo son opcionales y el motivo es de una lista cerrada', () => {
    expect(createAgendaItemSchema.safeParse(valid).success).toBe(true)
    expect(createAgendaItemSchema.safeParse({ ...valid, assignedUserId: 'user_1', overrideReason: 'urgencia' }).success).toBe(true)
    expect(createAgendaItemSchema.safeParse({ ...valid, assignedUserId: null, overrideReason: null }).success).toBe(true)
    expect(createAgendaItemSchema.safeParse({ ...valid, assignedUserId: 'user_1', overrideReason: 'porque sí' }).success).toBe(false)
    expect(createAgendaItemSchema.safeParse({ ...valid, assignedUserId: '' }).success).toBe(false)
  })
})
