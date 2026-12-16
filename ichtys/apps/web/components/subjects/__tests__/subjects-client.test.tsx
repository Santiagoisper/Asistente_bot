/**
 * @vitest-environment happy-dom
 */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import SubjectsClient from '../subjects-client'

/**
 * Alta de sujeto: al crear bien, la página ofrece «Dictar ahora» hacia la ficha del recién creado
 * (ahí vive el panel de dictado). La oferta solo aparece con el id real que devolvió el alta:
 * sin id no se inventa un enlace.
 */

const fetchMock = vi.fn()
vi.stubGlobal('fetch', fetchMock)

const created = { id: 's9', subjectCode: 'GZBO-009', status: 'screening', createdAt: '2026-12-16T00:00:00Z' }

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => [] } as never)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const dictarAhora = () => [...container.querySelectorAll('a')].find((a) => a.textContent?.trim() === 'Dictar ahora')

function clickAgregarSujeto() {
  const submit = [...container.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('Agregar sujeto')) as HTMLButtonElement
  act(() => submit.click())
}

async function flushUntil(predicate: () => boolean, rounds = 6): Promise<void> {
  for (let i = 0; i < rounds && !predicate(); i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

async function createSubject(postBody: unknown): Promise<void> {
  act(() => root.render(<SubjectsClient studyId="e1" />))
  const input = container.querySelector('#subjectCode') as HTMLInputElement
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
  act(() => {
    setter.call(input, 'GZBO-009')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  fetchMock.mockResolvedValueOnce({ ok: true, status: 201, json: async () => postBody } as never)
  clickAgregarSujeto()
  // Señal de completitud neutral (no el banner, que el propio test discute): GET inicial + POST + recarga.
  await flushUntil(() => fetchMock.mock.calls.length >= 3)
  expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(3)
}

describe('alta de sujeto: «Dictar ahora»', () => {
  it('tras crear, ofrece dictar y linkea a la ficha del creado', async () => {
    await createSubject(created)
    const dictar = dictarAhora()
    expect(dictar?.getAttribute('href')).toBe('/studies/e1/subjects/s9')
  })

  it('el botón lleva variante de tamaño (44 px): la base .b-btn no fija alto', async () => {
    // Rechazo del Reviewer en 7a70ce6: b-btn a secas mide ~19 px, incómodo al tacto.
    await createSubject(created)
    expect(dictarAhora()?.className).toContain('b-btn-m')
  })

  it('sin id en la respuesta del alta no ofrece el enlace (no lo inventa)', async () => {
    // El alta respondió 201 pero sin el sujeto: no hay a dónde mandar, así que no se dibuja nada.
    await createSubject({ error: 'unexpected' })
    expect(dictarAhora()).toBeUndefined()
  })

  it('un código duplicado muestra el error y no la oferta de dictar', async () => {
    act(() => root.render(<SubjectsClient studyId="e1" />))
    const input = container.querySelector('#subjectCode') as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
    act(() => {
      setter.call(input, 'GZBO-009')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    fetchMock.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: 'duplicate' }) } as never)
    clickAgregarSujeto()
    await flushUntil(() => container.textContent?.includes('ya existe') ?? false)
    expect(container.textContent).toContain('Ese código de sujeto ya existe en el estudio.')
    expect(dictarAhora()).toBeUndefined()
  })
})
