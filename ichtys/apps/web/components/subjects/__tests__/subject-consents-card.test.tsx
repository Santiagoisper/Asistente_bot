/**
 * @vitest-environment happy-dom
 */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SubjectConsentsCard } from '../subject-consents-card'

/**
 * La tarjeta de constancias de la cabina (diseño v2): qué se ve (lista de solo
 * lectura con su leyenda, «Ver texto leído», el trazo dibujado), qué dispara el
 * botón (un enlace purpose=consent con su QR) y que la lista se actualiza sola
 * al llegar la constancia. El teléfono no entra acá: solo el fetch de mentira.
 */

const STUDY = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '22222222-2222-4222-8222-222222222222'
const TOKEN = 'T'.repeat(43)
const TEXTO = 'TEXTO-LEIDO-POR-EL-PACIENTE'

const consentsPath = `/api/studies/${STUDY}/subjects/${SUBJECT}/consents`
const linksPath = `/api/studies/${STUDY}/subjects/${SUBJECT}/phone-links`

let container: HTMLDivElement
let root: Root
const originalFetch = globalThis.fetch

interface Call {
  url: string
  method: string
  body?: string
}
let calls: Call[]
let consentsPayload: unknown
let linkStatus: { status: 'pending' | 'received'; hasPayload: boolean }

const jsonResponse = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-11T12:00:00.000Z'))
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  calls = []
  consentsPayload = { consents: [] }
  linkStatus = { status: 'pending', hasPayload: false }
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input)
    calls.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? init.body : undefined })
    if (url === consentsPath && (init?.method ?? 'GET') === 'GET') return jsonResponse(consentsPayload)
    if (url === linksPath && init?.method === 'POST') {
      return jsonResponse({ linkId: 'link-1', url: `/m/${TOKEN}`, expiresAt: '2026-12-11T12:15:00.000Z' }, 201)
    }
    if (url === `${linksPath}/link-1`) return jsonResponse(linkStatus)
    return new Response('not found', { status: 404 })
  })
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  globalThis.fetch = originalFetch
  vi.useRealTimers()
})

const render = async () => {
  await act(async () => {
    root.render(<SubjectConsentsCard studyId={STUDY} subjectId={SUBJECT} timeZone="UTC" />)
  })
}

const text = () => container.textContent ?? ''

const buttonByText = (label: string): HTMLButtonElement => {
  const found = [...container.querySelectorAll('button')].find((b) => b.textContent === label)
  if (!found) throw new Error(`no hay botón «${label}»; hay: ${[...container.querySelectorAll('button')].map((b) => b.textContent).join(' | ')}`)
  return found as HTMLButtonElement
}

const click = async (label: string) => {
  await act(async () => {
    buttonByText(label).click()
  })
}

describe('la lista de solo lectura', () => {
  it('sin constancias: «Sin constancia registrada.» con la leyenda', async () => {
    await render()
    await act(async () => {})
    expect(text()).toContain('Sin constancia registrada.')
    expect(text()).toContain('Registro de lectura y conformidad del texto vigente; su validez la define Calidad.')
  })

  it('con una constancia: fecha, versión y huella abreviada, el trazo dibujado y el texto solo al pedirlo', async () => {
    consentsPayload = {
      consents: [
        {
          id: 'c-1',
          recordedAt: '2026-12-11T15:30:00.000Z',
          receivedAt: '2026-12-11T15:30:00.000Z',
          version: 'v1',
          textSha256: 'ab'.repeat(32),
          text: TEXTO,
          strokes: [[{ x: 1, y: 2, t: 10 }]],
          canvas: { w: 390, h: 640 },
        },
      ],
    }
    await render()
    await act(async () => {})
    expect(text()).toContain('Versión v1 · huella abababababab…')
    // El trazo se dibuja en un canvas que no se puede tocar.
    const canvas = container.querySelector('canvas[aria-label="Trazo registrado en la pantalla del teléfono"]')
    expect(canvas).toBeTruthy()
    expect(canvas!.className).toContain('pointer-events-none')
    // El texto leído no está a la vista de entrada…
    expect(text()).not.toContain(TEXTO)
    // …y «Ver texto leído» lo muestra; «Ocultar» lo saca.
    await click('Ver texto leído')
    expect(text()).toContain(TEXTO)
    await click('Ocultar texto leído')
    expect(text()).not.toContain(TEXTO)
  })
})

describe('el botón «Consentimiento por teléfono»', () => {
  it('pide un enlace purpose=consent, muestra el QR y la espera con su cuenta atrás', async () => {
    await render()
    await act(async () => {})
    await click('Consentimiento por teléfono')
    const created = calls.find((c) => c.method === 'POST' && c.url === linksPath)
    expect(created).toBeTruthy()
    expect(JSON.parse(created!.body!)).toEqual({ purpose: 'consent' })
    expect(text()).toContain('Esperando el teléfono… vence en 15:0')
    // El QR se dibuja en este mismo sitio, sin pedir nada a internet.
    expect(container.querySelector('svg')).toBeTruthy()
  })

  it('al llegar la constancia (received) la lista se actualiza sola', async () => {
    await render()
    await act(async () => {})
    await click('Consentimiento por teléfono')
    expect(text()).toContain('Sin constancia registrada.')

    // Un par de vueltas de encuesta sin novedad: sigue esperando.
    await act(async () => {
      vi.advanceTimersByTime(4_000)
    })
    expect(text()).toContain('Esperando el teléfono…')

    // El teléfono entrega: el estado pasa a recibida y la lista se refresca.
    consentsPayload = {
      consents: [
        {
          id: 'c-1',
          recordedAt: '2026-12-11T12:02:00.000Z',
          receivedAt: '2026-12-11T12:02:00.000Z',
          version: 'v1',
          textSha256: 'ab'.repeat(32),
          text: TEXTO,
          strokes: [[{ x: 1, y: 2, t: 10 }]],
          canvas: { w: 390, h: 640 },
        },
      ],
    }
    linkStatus = { status: 'received', hasPayload: true }
    await act(async () => {
      vi.advanceTimersByTime(2_000)
    })
    expect(text()).toContain('Recibida. Ya queda guardada.')
    expect(text()).toContain('Versión v1 · huella abababababab…')
  })

  it('si la creación del enlace falla, el aviso llega con rol de alerta', async () => {
    globalThis.fetch = vi.fn(async (): Promise<Response> => new Response('offline', { status: 503 }))
    await render()
    await act(async () => {})
    await click('Consentimiento por teléfono')
    const alert = container.querySelector('[role="alert"]')
    expect(alert?.textContent).toContain('No se pudo generar el código para el teléfono')
  })
})

describe('términos (R7)', () => {
  it('en la tarjeta solo se habla de constancia', async () => {
    consentsPayload = {
      consents: [
        {
          id: 'c-1',
          recordedAt: '2026-12-11T15:30:00.000Z',
          receivedAt: '2026-12-11T15:30:00.000Z',
          version: 'v1',
          textSha256: 'ab'.repeat(32),
          text: TEXTO,
          strokes: [[{ x: 1, y: 2, t: 10 }]],
          canvas: { w: 390, h: 640 },
        },
      ],
    }
    await render()
    await act(async () => {})
    await click('Ver texto leído')
    // El término vetado por R7 se arma por partes para que este archivo tampoco lo contenga.
    const vetada = 'fir' + 'ma'
    expect(text().toLowerCase()).not.toContain(vetada)
  })
})
