import { describe, expect, it } from 'vitest'
import { pickerVisitsFrom, repeatedVisit, suggestedVisitName } from '../agenda-picker'

const visits = [
  { name: 'V1', state: 'done' as const, occurredOn: '2026-12-01', suggested: false },
  { name: 'V2', state: 'done' as const, occurredOn: '2026-12-08', suggested: false },
  { name: 'V3', state: 'pending' as const, occurredOn: null, suggested: true },
]

describe('selector de visitas de la agenda', () => {
  it('sugiere la visita que toca: la siguiente a la última hecha, nunca una hecha', () => {
    expect(suggestedVisitName(visits)).toBe('V3')
    expect(suggestedVisitName(visits.map((v) => ({ ...v, suggested: false })))).toBeNull()
  })

  it('detecta que el título repite una visita ya hecha, sin mayúsculas ni espacios de más', () => {
    expect(repeatedVisit(visits, ' v2 ')?.name).toBe('V2')
    expect(repeatedVisit(visits, 'V3')).toBeNull()
    expect(repeatedVisit(visits, '')).toBeNull()
  })

  it('lee la respuesta de la ruta y descarta lo que no tiene la forma esperada', () => {
    const body = { progress: [{ visit: { name: 'V1' }, state: 'done', occurredOn: '2026-12-01', suggested: false }, { visit: { name: 7 }, state: 'done' }, { visit: { name: 'V9' }, state: 'rara' }, null] }
    expect(pickerVisitsFrom(body)).toEqual([{ name: 'V1', state: 'done', occurredOn: '2026-12-01', suggested: false }])
    expect(pickerVisitsFrom(null)).toEqual([])
    expect(pickerVisitsFrom({ progress: 'x' })).toEqual([])
  })
})
