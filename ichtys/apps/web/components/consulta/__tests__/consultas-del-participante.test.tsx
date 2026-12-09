/**
 * @vitest-environment happy-dom
 */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConsultasDelParticipante } from '../consultas-del-participante'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const BASE = '/api/studies/e1/subjects/s1/consultas'
const C1 = { id: 'c1', createdAt: '2026-12-09T15:30:00.000Z', esAutor: true, aprobada: false }

describe('ConsultasDelParticipante', () => {
  let container: HTMLDivElement
  let root: Root
  const fetchMock = vi.fn()
  const texto = () => container.textContent ?? ''
  const boton = () => [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('consulta de prueba')) as HTMLButtonElement | undefined
  const montar = async () => {
    await act(async () => root.render(<ConsultasDelParticipante studyId="e1" subjectId="s1" timeZone="America/Argentina/Buenos_Aires" />))
  }

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  it('lista las consultas con su estado y un enlace a cada una', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { consultas: [C1, { ...C1, id: 'c2', aprobada: true, esAutor: false }] }))
    await montar()
    expect(fetchMock).toHaveBeenCalledWith(BASE, { cache: 'no-store' })
    expect(texto()).toContain('Pendiente de aprobar')
    expect(texto()).toContain('Aprobada · de otra persona')
    expect(container.querySelector('a')!.getAttribute('href')).toBe('/studies/e1/subjects/s1/consultas/c1')
  })

  it('sin consultas lo dice y deja crear una de prueba', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { consultas: [] }))
    await montar()
    expect(texto()).toContain('Todavía no hay consultas.')
    expect(boton()).toBeDefined()
  })

  it.each([403, 404])('si el servidor responde %s, el bloque no se muestra', async (status) => {
    fetchMock.mockResolvedValueOnce(json(status))
    await montar()
    expect(container.innerHTML).toBe('')
  })

  it('crear manda un POST sin cuerpo y vuelve a leer el listado', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { consultas: [] })).mockResolvedValueOnce(json(201, { status: 'created', consultaId: 'nueva' })).mockResolvedValueOnce(json(200, { consultas: [C1] }))
    await montar()
    await act(async () => void boton()!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(fetchMock).toHaveBeenNthCalledWith(2, BASE, { method: 'POST' })
    expect(texto()).toContain('Pendiente de aprobar')
  })

  it.each([
    [503, 'cifrado de datos clínicos'],
    [429, 'Demasiados intentos'],
    [500, 'No se pudo crear la consulta de prueba.'],
  ])('si crear responde %s, lo explica y no recarga el listado', async (status, frase) => {
    fetchMock.mockResolvedValueOnce(json(200, { consultas: [] })).mockResolvedValueOnce(json(status))
    await montar()
    await act(async () => void boton()!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(texto()).toContain(frase)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('si el listado falla, muestra un error en simple', async () => {
    fetchMock.mockResolvedValueOnce(json(500))
    await montar()
    expect(texto()).toContain('No se pudieron cargar las consultas.')
  })
})
