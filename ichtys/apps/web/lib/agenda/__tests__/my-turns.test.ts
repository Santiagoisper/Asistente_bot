import { describe, expect, it } from 'vitest'
import { groupTurnsByDay, lastDayExclusive, MY_TURNS_DAYS, parseTurnsView } from '../my-turns'
import type { AgendaCard } from '../agenda-view'

const card = (id: string, day: string, time: string, status: AgendaCard['status'] = 'scheduled'): AgendaCard => ({
  id, studyId: 's', studyLabel: 'E', subjectCode: null, title: id, kind: 'visit', day, time, durationMinutes: 30, status, notes: null, assignedUserId: 'u', assignedOverrideReason: null,
})

describe('Mis turnos — vista y rango', () => {
  it('por defecto muestra los míos; solo «todos» muestra todos', () => {
    expect(parseTurnsView(undefined)).toBe('mine')
    expect(parseTurnsView('cualquier-cosa')).toBe('mine')
    expect(parseTurnsView('todos')).toBe('all')
  })
  it('el rango cubre hoy y los seis días siguientes', () => {
    expect(MY_TURNS_DAYS).toBe(7)
    expect(lastDayExclusive('2026-12-14')).toBe('2026-12-21')
  })
})

describe('Mis turnos — agrupar por día', () => {
  it('agrupa por día en orden, conserva el orden dentro del día y deja afuera los cancelados', () => {
    const days = groupTurnsByDay([card('c', '2026-12-15', '10:00'), card('a', '2026-12-14', '09:00'), card('x', '2026-12-14', '11:00', 'cancelled'), card('b', '2026-12-14', '12:00')])
    expect(days.map((d) => d.day)).toEqual(['2026-12-14', '2026-12-15'])
    expect(days[0]!.cards.map((c) => c.id)).toEqual(['a', 'b'])
  })
  it('un día con solo turnos cancelados no aparece', () => {
    expect(groupTurnsByDay([card('x', '2026-12-14', '09:00', 'cancelled')])).toEqual([])
  })
})
