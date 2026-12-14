import { describe, expect, it } from 'vitest'
import { activeCompletions, canRegister, computeVisitProgress, type VisitRecordLite } from '../visit-progress'
import type { VisitSheetRow } from '../visit-sheet'

const sheet = ['V1', 'V2', 'V3', 'V4'].map(
  (name, i) => ({ order: i + 1, name, label: null, day: null, window: '—', procedures: [], conditions: [], sourcePages: [], needsReview: false }) as VisitSheetRow,
)
const done = (id: string, visitName: string): VisitRecordLite => ({ id, kind: 'completed', visitName, occurredOn: '2026-12-01', voidsId: null })
const voided = (id: string, voidsId: string): VisitRecordLite => ({ id, kind: 'voided', visitName: 'x', occurredOn: null, voidsId })
const states = (r: VisitRecordLite[]) => computeVisitProgress(sheet, r).map((p) => p.state)
const suggested = (r: VisitRecordLite[]) => computeVisitProgress(sheet, r).find((p) => p.suggested)?.visit.name

describe('avance de visitas del paciente', () => {
  it('sin registros, toca la primera', () => {
    expect(states([])).toEqual(['pending', 'pending', 'pending', 'pending'])
    expect(suggested([])).toBe('V1')
  })

  it('hecha la 2, la 2 no se repite y toca la 3', () => {
    const records = [done('a', 'V1'), done('b', 'V2')]
    expect(states(records)).toEqual(['done', 'done', 'pending', 'pending'])
    expect(suggested(records)).toBe('V3')
    expect(canRegister(computeVisitProgress(sheet, records), 'V2')).toBe(false)
    expect(canRegister(computeVisitProgress(sheet, records), 'V3')).toBe(true)
  })

  it('una anterior sin hacer queda omitida y no se esconde, pero la sugerida sigue a la última hecha', () => {
    const records = [done('a', 'V1'), done('c', 'V3')]
    expect(states(records)).toEqual(['done', 'skipped', 'done', 'pending'])
    expect(suggested(records)).toBe('V4')
    expect(canRegister(computeVisitProgress(sheet, records), 'V2')).toBe(true)
  })

  it('anular un registro vuelve a dejar la visita pendiente y sugerida', () => {
    const records = [done('a', 'V1'), done('b', 'V2'), voided('v', 'b')]
    expect(states(records)).toEqual(['done', 'pending', 'pending', 'pending'])
    expect(suggested(records)).toBe('V2')
    expect(activeCompletions(records).map((r) => r.id)).toEqual(['a'])
  })

  it('compara los nombres sin importar mayúsculas ni espacios', () => {
    expect(states([done('a', ' v1 ')])[0]).toBe('done')
  })

  it('con todo hecho no sugiere ninguna', () => {
    expect(suggested(['V1', 'V2', 'V3', 'V4'].map((n, i) => done(String(i), n)))).toBeUndefined()
  })

  it('una visita que no está en el cronograma no se puede registrar', () => {
    expect(canRegister(computeVisitProgress(sheet, []), 'V9')).toBe(false)
  })
})
