import type { AgendaCard } from './agenda-view'
import { addDays } from './agenda-time'

/** Cuántos días hacia adelante muestra «Mis turnos», contando hoy. */
export const MY_TURNS_DAYS = 7

export type TurnsView = 'mine' | 'all'

/** Qué mostrar según el parámetro de la dirección: «Mis turnos» salvo que pidan todos. */
export function parseTurnsView(value: unknown): TurnsView {
  return value === 'todos' ? 'all' : 'mine'
}

/** Límite (exclusivo) del rango: el día siguiente al último que se muestra. */
export function lastDayExclusive(today: string): string {
  return addDays(today, MY_TURNS_DAYS)
}

export interface TurnsDay {
  day: string
  cards: AgendaCard[]
}

/** Turnos vigentes agrupados por día, de hoy en adelante, en el orden en que vienen. */
export function groupTurnsByDay(cards: AgendaCard[]): TurnsDay[] {
  const days = new Map<string, AgendaCard[]>()
  for (const card of cards) {
    if (card.status === 'cancelled') continue
    const list = days.get(card.day) ?? []
    list.push(card)
    days.set(card.day, list)
  }
  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, list]) => ({ day, cards: list }))
}
