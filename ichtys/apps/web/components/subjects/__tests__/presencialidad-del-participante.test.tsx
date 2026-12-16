// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PresencialidadDelParticipante } from '../presencialidad-del-participante'
import { formatDateTime } from '../../../lib/os/date-time'

/**
 * La tarjeta «Presencialidad» de la ficha (D26): los tres estados con color Y
 * texto, la hora en la zona del centro, el aviso honesto, y JAMÁS coordenadas
 * ni la frase «no presencial». Quien no ve la ficha (403/404) o la instalación
 * sin tabla/cifrado (503) no ve la tarjeta.
 */

const ZONA = 'America/Argentina/Buenos_Aires'

const verified = {
  verdict: 'verified',
  distanceM: 29,
  thresholdM: 122,
  missing: null,
  moments: {
    consent: { registered: true, takenAt: '2026-12-16T15:00:00.000Z', result: 'position' },
    recording: { registered: true, takenAt: '2026-12-16T15:04:00.000Z', result: 'position' },
  },
} as const

const review = { ...verified, verdict: 'review', distanceM: 1446, thresholdM: 110 } as const

const sinDato = {
  verdict: 'no_data',
  distanceM: null,
  thresholdM: null,
  missing: 'consent',
  moments: {
    consent: { registered: true, takenAt: '2026-12-16T15:00:00.000Z', result: 'denied' },
    recording: { registered: true, takenAt: '2026-12-16T15:04:00.000Z', result: 'position' },
  },
} as const

async function renderizar(view: unknown, status = 200): Promise<{ texto: () => string; root: Root; container: HTMLElement }> {
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(view), { status, headers: { 'content-type': 'application/json' } }))
  vi.stubGlobal('fetch', fetchMock)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(<PresencialidadDelParticipante studyId="estudio-1" subjectId="sujeto-1" timeZone={ZONA} />)
  })
  return { texto: () => container.textContent ?? '', root, container }
}

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('PresencialidadDelParticipante (D26)', () => {
  it('verificado: badge con TEXTO (no solo color), horas en la zona del centro y aviso honesto', async () => {
    const { texto } = await renderizar(verified)
    expect(texto()).toContain('Presencial verificado')
    expect(texto()).toContain(formatDateTime('2026-12-16T15:00:00.000Z', ZONA))
    expect(texto()).toContain(formatDateTime('2026-12-16T15:04:00.000Z', ZONA))
    expect(texto()).toContain('Es evidencia de apoyo, no una verificación legal')
    expect(texto()).toContain('~29 m')
  })

  it('a revisar: dice «A revisar» con la distancia aproximada, y NUNCA «no presencial»', async () => {
    const { texto } = await renderizar(review)
    expect(texto()).toContain('A revisar')
    expect(texto()).toContain('~1,4 km')
    expect(texto()).not.toContain('no presencial')
    expect(texto()).not.toContain('No presencial')
  })

  it('sin dato: dice «Sin dato» con el motivo legible del lado que falta', async () => {
    const { texto } = await renderizar(sinDato)
    expect(texto()).toContain('Sin dato')
    expect(texto()).toContain('falta la ubicación de la constancia del paciente')
    expect(texto()).toContain('permiso denegado')
    expect(texto()).not.toContain('no presencial')
  })

  it('403 / 404 / 503 → la tarjeta NO se dibuja (quien no ve la ficha no ve esto)', async () => {
    for (const status of [403, 404, 503]) {
      const { container, texto } = await renderizar({ error: 'x' }, status)
      expect(texto()).toBe('')
      expect(container.querySelector('section')).toBeNull()
    }
  })

  it('error de red → mensaje visible, sin estados falsos', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('red'))
    vi.stubGlobal('fetch', fetchMock)
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    await act(async () => {
      root.render(<PresencialidadDelParticipante studyId="e" subjectId="s" timeZone={ZONA} />)
    })
    expect(container.textContent).toContain('No se pudo cargar la presencialidad')
    expect(container.textContent).not.toContain('Presencial verificado')
    expect(container.textContent).not.toContain('Sin dato')
  })

  it('en pantalla no aparece coordenada alguna (regresión de fuga)', async () => {
    const { texto } = await renderizar(verified)
    expect(texto()).not.toContain('-34')
    expect(texto()).not.toContain('-58')
    expect(texto()).not.toContain('latitude')
  })
})

/**
 * Mutaciones L-003 (sed inverso, NUNCA git checkout --):
 * 1. `res.status === 403 || res.status === 404 || res.status === 503` → sacar el
 *    403: el test de ocultamiento debe fallar.
 * 2. Cambiar el título del veredicto review a «No presencial»: el test de «a
 *    revisar» debe fallar.
 * 3. `formatDateTime(momento.takenAt, timeZone)` → `momento.takenAt`: el test de
 *    horas en la zona del centro debe fallar.
 */
