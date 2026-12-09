/**
 * @vitest-environment happy-dom
 */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConsultaConectada } from '../consulta-conectada'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/**
 * La pantalla conectada a las rutas (PROTOTIPO). El servidor decide todo; acá se prueba que se
 * cite la revisión correcta (hash vigente) y que cada respuesta del servidor se explique en simple.
 */
const H1 = 'a'.repeat(64)
const H2 = 'b'.repeat(64)
const lectura = (extra: Record<string, unknown> = {}) => ({
  vista: {
    tramos: [{ id: 'b', inicioMs: 0, finMs: 3000, texto: 'Me duele la cabeza.', rol: 'paciente' }],
    frases: [{ id: 'f1', texto: 'Refiere cefalea.', tramos: ['b'] }],
    avisos: [],
    resumen: { medico: 0, paciente: 1, incierto: 0 },
  },
  baseHash: H1,
  numero: 1,
  aprobada: false,
  esAutor: true,
  ...extra,
})
const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('ConsultaConectada', () => {
  let container: HTMLDivElement
  let root: Root
  const fetchMock = vi.fn()
  const texto = () => container.textContent ?? ''
  const boton = (t: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(t)) as HTMLButtonElement
  const click = async (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  const escribir = async (el: HTMLTextAreaElement, v: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, v)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    })
  const montar = async () => {
    await act(async () => {
      root.render(<ConsultaConectada studyId="est" subjectId="suj" consultaId="con" />)
    })
    await act(async () => {}) // deja resolver la lectura
  }
  const llamadas = (sufijo: string) => fetchMock.mock.calls.filter(([u]) => String(u).endsWith(sufijo))

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  it('lee la consulta, la muestra y no promete una aprobación formal', async () => {
    fetchMock.mockResolvedValueOnce(json(200, lectura()))
    await montar()
    expect(texto()).toContain('Refiere cefalea.')
    expect(texto()).toContain('todavía no tiene el valor de una aprobación electrónica formal')
    expect(texto()).not.toContain('datos simulados')
    expect(String(fetchMock.mock.calls[0]![0])).toBe('/api/studies/est/subjects/suj/consultas/con')
  })

  it('guarda citando el hash vigente y aprueba citando el hash NUEVO que devolvió el guardado', async () => {
    fetchMock.mockResolvedValueOnce(json(200, lectura())).mockResolvedValueOnce(json(200, { status: 'saved', numero: 2, hash: H2 })).mockResolvedValueOnce(json(200, { status: 'approved' }))
    await montar()
    await escribir(container.querySelector('textarea') as HTMLTextAreaElement, 'Refiere cefalea desde ayer.')
    await click(boton('Guardar cambios'))
    expect(JSON.parse(llamadas('/revisiones')[0]![1].body)).toMatchObject({ baseHash: H1 })
    await click(boton('Aprobar nota'))
    expect(JSON.parse(llamadas('/aprobacion')[0]![1].body)).toEqual({ revisionHash: H2, confirmados: [] })
    expect(texto()).toContain('Nota aprobada.')
  })

  it('un 409 al guardar explica que hay una versión más nueva y conserva el texto en pantalla', async () => {
    fetchMock.mockResolvedValueOnce(json(200, lectura())).mockResolvedValueOnce(json(409, { error: 'stale' }))
    await montar()
    await escribir(container.querySelector('textarea') as HTMLTextAreaElement, 'Mi cambio.')
    await click(boton('Guardar cambios'))
    expect(texto()).toContain('versión más nueva')
    expect((container.querySelector('textarea') as HTMLTextAreaElement).value).toBe('Mi cambio.')
  })

  it('un 403 al aprobar dice que solo aprueba quien hizo la consulta, y no marca la nota como aprobada', async () => {
    fetchMock.mockResolvedValueOnce(json(200, lectura({ esAutor: false }))).mockResolvedValueOnce(json(403, { error: 'not_creator' }))
    await montar()
    expect(texto()).toContain('solo quien hizo la consulta puede aprobarla')
    await click(boton('Aprobar nota'))
    expect(texto()).toContain('Solo puede aprobar la nota quien hizo la consulta.')
    expect(texto()).not.toContain('Nota aprobada.')
  })

  it('una consulta ya aprobada se avisa como tal', async () => {
    fetchMock.mockResolvedValueOnce(json(200, lectura({ aprobada: true })))
    await montar()
    expect(texto()).toContain('ya fue aprobada')
  })

  it.each([
    [404, 'No se encontró la consulta.'],
    [500, 'No se pudo abrir la consulta.'],
  ])('si la lectura responde %i muestra «%s»', async (status, mensaje) => {
    fetchMock.mockResolvedValueOnce(json(status))
    await montar()
    expect(texto()).toContain(mensaje)
  })
})
