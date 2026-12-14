/**
 * @vitest-environment happy-dom
 */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }))

import { MyTurns } from '../my-turns'
import type { AgendaCard } from '../../../lib/agenda/agenda-view'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let container: HTMLDivElement
let root: Root

const card = (id: string, day: string, time: string): AgendaCard => ({
  id, studyId: 's', studyLabel: 'PROTO-2', subjectCode: '001-001', title: `Visita ${id}`, kind: 'visit', day, time, durationMinutes: 30, status: 'scheduled', notes: null, assignedUserId: 'u', assignedOverrideReason: null,
})
const render = async (props: React.ComponentProps<typeof MyTurns>) => {
  await act(async () => root.render(<MyTurns {...props} />))
}

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe('Mis turnos — pantalla de Inicio', () => {
  it('agrupa por día en desplegables y deja abierto solo el de hoy', async () => {
    await render({ cards: [card('a', '2026-12-14', '09:00'), card('b', '2026-12-15', '10:30')], view: 'mine', today: '2026-12-14' })
    const details = [...container.querySelectorAll('details')]
    expect(details).toHaveLength(2)
    expect(details[0]!.open).toBe(true)
    expect(details[1]!.open).toBe(false)
    expect(details[0]!.textContent).toContain('Hoy')
    expect(container.textContent).toContain('09:00')
    expect(container.textContent).toContain('10:30')
  })

  it('el selector tiene los dos enlaces y marca el activo', async () => {
    await render({ cards: [card('a', '2026-12-14', '09:00')], view: 'all', today: '2026-12-14' })
    const links = [...container.querySelectorAll('nav a')]
    expect(links.map((a) => a.textContent)).toEqual(['Mis turnos', 'Todos los turnos del estudio'])
    expect(links[0]!.getAttribute('href')).toBe('/inicio')
    expect(links[1]!.getAttribute('href')).toBe('/inicio?turnos=todos')
    expect(links[1]!.getAttribute('aria-current')).toBe('page')
    expect(links[0]!.getAttribute('aria-current')).toBeNull()
  })

  it('sin turnos propios, dice que no hay y enlaza a la agenda', async () => {
    await render({ cards: [], view: 'mine', today: '2026-12-14' })
    expect(container.textContent).toContain('No tenés turnos asignados')
    expect(container.querySelector('a[href="/agenda"]')).not.toBeNull()
    expect(container.querySelector('details')).toBeNull()
  })

  it('sin turnos en la vista de todos, usa otro mensaje', async () => {
    await render({ cards: [], view: 'all', today: '2026-12-14' })
    expect(container.textContent).toContain('No hay turnos en los próximos días')
  })
})
