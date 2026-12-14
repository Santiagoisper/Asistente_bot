/**
 * @vitest-environment happy-dom
 */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DELEGATION_ERROR_TEXTS, ORIGIN_TEXTS, ROLE_TEXTS, STATUS_TEXTS, TASK_TEXTS } from '../../../lib/access/delegation-ui'
import { DelegationsPanel } from '../delegations-panel'

/**
 * El panel de delegaciones contra la API de mentira. Los textos se comparan contra las constantes de
 * delegation-ui.ts (L6); el alta se comprueba por el pedido que sale (método, ruta y cuerpo).
 */

const STUDIES = [{ id: 'st-1', name: 'Metabólica' }]
const PEOPLE = [
  { userId: 'user-2', name: 'Carla' },
  { userId: 'user-3', name: 'Diego' },
]

let rows: Array<Record<string, unknown>>
let postStatus = 201
let postError = ''

const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input)
  const method = init?.method ?? 'GET'
  if (url === '/api/studies/st-1/delegations' && method === 'GET') return Response.json({ delegations: rows })
  if (url === '/api/studies/st-1/delegations' && method === 'POST') {
    return postStatus === 201 ? Response.json({ id: 'nueva' }, { status: 201 }) : Response.json({ error: postError }, { status: postStatus })
  }
  if (url.startsWith('/api/studies/st-1/delegations/') && method === 'DELETE') {
    rows = []
    return Response.json({ id: 'baja' })
  }
  return Response.json({ error: 'invalid_input' }, { status: 400 })
})

let container: HTMLDivElement
let root: Root

const row = (extra: Record<string, unknown> = {}) => ({
  id: 'd1',
  userId: 'user-2',
  studyRole: 'sub_i',
  tasks: ['visitas', 'evolucion'],
  validFrom: '2026-12-01',
  validUntil: null,
  origin: 'espejo_crf',
  status: 'current',
  ...extra,
})

async function settled(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

async function openStudy(): Promise<void> {
  const details = container.querySelector('details') as HTMLDetailsElement
  await act(async () => {
    details.open = true
  })
  await settled()
}

function setValue(el: HTMLSelectElement | HTMLInputElement, value: string): void {
  act(() => {
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
  })
}

const button = (text: string): HTMLButtonElement => {
  const found = [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)
  if (!found) throw new Error(`no hay botón «${text}»`)
  return found as HTMLButtonElement
}

function fillForm(): void {
  setValue(container.querySelector('select[aria-label^="Persona"]') as HTMLSelectElement, 'user-3')
  setValue(container.querySelector('select[aria-label^="Rol"]') as HTMLSelectElement, 'pi')
  const visitas = [...container.querySelectorAll('input[type="checkbox"]')].find((c) => c.parentElement?.textContent === TASK_TEXTS.visitas)!
  act(() => (visitas as HTMLInputElement).click())
  setValue(container.querySelector('input[aria-label^="Desde"]') as HTMLInputElement, '2026-12-10')
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  rows = [row()]
  postStatus = 201
  postError = ''
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<DelegationsPanel studies={STUDIES} people={PEOPLE} />))
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe('DelegationsPanel', () => {
  it('no pide nada hasta que se abre el estudio; al abrir lista con nombre, rol, tareas, fechas, origen y estado', async () => {
    expect(fetchMock).not.toHaveBeenCalled()
    await openStudy()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const text = container.textContent ?? ''
    expect(text).toContain('Carla')
    expect(text).toContain(ROLE_TEXTS.sub_i)
    expect(text).toContain(`${TASK_TEXTS.visitas}, ${TASK_TEXTS.evolucion}`)
    expect(text).toContain('Desde 01/12/2026 sin fecha de fin')
    expect(text).toContain(ORIGIN_TEXTS.espejo_crf)
    expect(text).toContain(STATUS_TEXTS.current)
  })

  it('un estudio sin delegaciones lo dice', async () => {
    rows = []
    await openStudy()
    expect(container.textContent).toContain('Todavía no hay delegaciones cargadas')
  })

  it('el botón de carga queda apagado hasta completar persona, rol, una tarea y desde', async () => {
    await openStudy()
    expect(button('Cargar delegación').disabled).toBe(true)
    fillForm()
    expect(button('Cargar delegación').disabled).toBe(false)
  })

  it('cargar manda el pedido exacto, limpia el formulario y avisa', async () => {
    await openStudy()
    fillForm()
    await act(async () => button('Cargar delegación').click())
    await settled()
    const call = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!
    expect(call[0]).toBe('/api/studies/st-1/delegations')
    expect(JSON.parse(String(call[1]!.body))).toEqual({
      userId: 'user-3',
      studyRole: 'pi',
      tasks: ['visitas'],
      validFrom: '2026-12-10',
      validUntil: null,
      origin: 'alphi',
    })
    expect(container.textContent).toContain('Delegación cargada.')
    expect(button('Cargar delegación').disabled).toBe(true)
  })

  it('un rechazo del servidor se muestra con su texto, como alerta, y no borra lo escrito', async () => {
    postStatus = 403
    postError = 'self_delegation'
    await openStudy()
    fillForm()
    await act(async () => button('Cargar delegación').click())
    await settled()
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(DELEGATION_ERROR_TEXTS.self_delegation)
    expect(button('Cargar delegación').disabled).toBe(false)
  })

  it('dar de baja manda DELETE a la delegación y vuelve a listar', async () => {
    await openStudy()
    await act(async () => button('Dar de baja').click())
    await settled()
    const call = fetchMock.mock.calls.find(([, init]) => init?.method === 'DELETE')!
    expect(call[0]).toBe('/api/studies/st-1/delegations/d1')
    expect(container.textContent).toContain('Delegación dada de baja.')
    expect(container.textContent).toContain('Todavía no hay delegaciones cargadas')
  })

  it('sin estudios no dibuja nada; ningún texto lleva el término vetado por R7', async () => {
    await openStudy()
    expect((container.textContent ?? '').toLowerCase()).not.toContain('fir' + 'ma')
    act(() => root.render(<DelegationsPanel studies={[]} people={PEOPLE} />))
    expect(container.innerHTML).toBe('')
  })
})
