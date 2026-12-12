/**
 * @vitest-environment happy-dom
 */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PhoneLinkScreen } from '../phone-link-screen'
import { PHONE_MIC_MEDIA_CONSTRAINTS } from '../../../lib/phone-links/phone-mic-constraints'
import { PHONE_SCREEN_MESSAGES } from '../../../lib/phone-links/phone-screen-errors'
import { SimulatedPhonePublicServer } from './simulated-phone-public-server'

let container: HTMLDivElement
let root: Root
let server: SimulatedPhonePublicServer

const originalFetch = globalThis.fetch
const originalMediaDevices = navigator.mediaDevices
const originalMediaRecorder = globalThis.MediaRecorder

class FakeAudioContext {
  createMediaStreamSource() {
    return { connect: vi.fn(), disconnect: vi.fn() }
  }
  createAnalyser() {
    return {
      fftSize: 1024,
      getFloatTimeDomainData: (buf: Float32Array) => buf.fill(0),
    }
  }
  async close(): Promise<void> {}
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-11T12:00:00.000Z'))
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)

  server = new SimulatedPhonePublicServer()
  globalThis.fetch = server.fetchImpl
  Object.defineProperty(globalThis, 'AudioContext', {
    configurable: true,
    writable: true,
    value: FakeAudioContext,
  })

  const tracks = [{ stop: vi.fn() }]
  const fakeStream = { getTracks: () => tracks } as unknown as MediaStream
  const getUserMedia = vi.fn().mockResolvedValue(fakeStream)
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia },
  })

  class MockMediaRecorder {
    static isTypeSupported = () => true
    mimeType = 'audio/webm;codecs=opus'
    state: 'inactive' | 'recording' = 'inactive'
    ondataavailable: ((event: { data: Blob }) => void) | null = null
    onstop: (() => void) | null = null
    constructor(_stream: MediaStream, _opts?: MediaRecorderOptions) {}
    start() {
      this.state = 'recording'
      this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3])], { type: this.mimeType }) })
    }
    stop() {
      this.state = 'inactive'
      this.onstop?.()
    }
  }
  Object.defineProperty(globalThis, 'MediaRecorder', {
    configurable: true,
    writable: true,
    value: MockMediaRecorder,
  })
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  globalThis.fetch = originalFetch
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: originalMediaDevices })
  Object.defineProperty(globalThis, 'MediaRecorder', { configurable: true, writable: true, value: originalMediaRecorder })
  vi.useRealTimers()
})

function renderScreen(token: string) {
  act(() => {
    root.render(<PhoneLinkScreen token={token} fetchImpl={server.fetchImpl} />)
  })
}

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('PhoneLinkScreen — contrato público', () => {
  it('modo mic: GET luego POST audio y mensaje de listo', async () => {
    server.addLink({
      token: 'tok-mic',
      purpose: 'mic',
      expiresAt: '2026-12-11T13:00:00.000Z',
      uploaded: false,
    })
    renderScreen('tok-mic')
    await flushMicrotasks()
    expect(container.textContent).toContain(PHONE_SCREEN_MESSAGES.distance)

    const grabar = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Grabar'))
    expect(grabar).toBeTruthy()
    await act(async () => grabar!.click())
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({ audio: PHONE_MIC_MEDIA_CONSTRAINTS })

    const parar = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Parar'))
    await act(async () => parar!.click())
    await flushMicrotasks()

    expect(server.requests.some((r) => r.method === 'POST' && r.url.includes('/audio'))).toBe(true)
    expect(container.textContent).toContain(PHONE_SCREEN_MESSAGES.micReady)
  })

  it('enlace vencido en GET → mensaje en español', async () => {
    server.addLink({
      token: 'tok-old',
      purpose: 'mic',
      expiresAt: '2026-12-11T11:00:00.000Z',
      uploaded: false,
    })
    renderScreen('tok-old')
    await flushMicrotasks()
    expect(container.textContent).toContain('venció')
  })

  it('sin conexión → mensaje de sin conexión', async () => {
    const offlineFetch = vi.fn().mockRejectedValue(new TypeError('failed'))
    act(() => {
      root.render(<PhoneLinkScreen token="tok-any" fetchImpl={offlineFetch} />)
    })
    await flushMicrotasks()
    expect(container.textContent).toContain('Sin conexión')
  })

  it('micrófono denegado → mensaje de permiso', async () => {
    server.addLink({
      token: 'tok-mic2',
      purpose: 'mic',
      expiresAt: '2026-12-11T13:00:00.000Z',
      uploaded: false,
    })
    vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValueOnce(new DOMException('denied'))
    renderScreen('tok-mic2')
    await flushMicrotasks()
    const grabar = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Grabar'))
    await act(async () => grabar!.click())
    await flushMicrotasks()
    expect(container.textContent).toContain('Sin permiso de micrófono')
  })

  it('modo consent: muestra título constancia y POST consent', async () => {
    server.addLink({
      token: 'tok-consent',
      purpose: 'consent',
      expiresAt: '2026-12-11T13:00:00.000Z',
      uploaded: false,
      consent: { text: 'Texto de ejemplo para leer.', version: 'v1' },
    })
    renderScreen('tok-consent')
    await flushMicrotasks()
    expect(container.textContent).toContain(PHONE_SCREEN_MESSAGES.consentTitle)
    expect(container.textContent).toContain('Texto de ejemplo')

    const checkbox = container.querySelector('input[type="checkbox"]') as HTMLInputElement
    await act(async () => {
      checkbox.click()
    })

    const canvas = container.querySelector('canvas')!
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 200 } as DOMRect)
    ;(canvas as HTMLCanvasElement & { setPointerCapture: () => void }).setPointerCapture = () => {}
    ;(canvas as HTMLCanvasElement & { releasePointerCapture: () => void }).releasePointerCapture = () => {}
    await act(async () => {
      canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: 10, clientY: 10, bubbles: true, pointerId: 1 }))
      canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: 50, clientY: 50, bubbles: true, pointerId: 1 }))
      canvas.dispatchEvent(new PointerEvent('pointerup', { clientX: 50, clientY: 50, bubbles: true, pointerId: 1 }))
    })
    await flushMicrotasks()

    const enviar = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Enviar constancia'))
    expect(enviar?.disabled).toBe(false)
    await act(async () => enviar!.click())
    await flushMicrotasks()

    const consentPost = server.requests.find((r) => r.method === 'POST' && r.url.includes('/consent'))
    expect(consentPost).toBeTruthy()
    const body = JSON.parse(consentPost!.body!)
    expect(body.accepted).toBe(true)
    expect(body.strokes.length).toBeGreaterThan(0)
    expect(body.canvas.w).toBeGreaterThan(0)
    expect(container.textContent).toContain(PHONE_SCREEN_MESSAGES.micReady)
  })

  it('enlace ya usado en GET → mensaje ya se usó', async () => {
    server.addLink({
      token: 'tok-used',
      purpose: 'mic',
      expiresAt: '2026-12-11T13:00:00.000Z',
      uploaded: true,
    })
    renderScreen('tok-used')
    await flushMicrotasks()
    expect(container.textContent).toContain('ya se usó')
  })

  it('429 con retryAfterSeconds en el GET → «Demasiados intentos» con los segundos, no el genérico', async () => {
    const limitedFetch = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'rate_limited', retryAfterSeconds: 37 }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      }),
    ) as unknown as typeof fetch
    act(() => {
      root.render(<PhoneLinkScreen token="tok-rate" fetchImpl={limitedFetch} />)
    })
    await flushMicrotasks()
    expect(container.textContent).toContain('Demasiados intentos seguidos')
    expect(container.textContent).toContain('37 segundos')
    expect(container.textContent).not.toContain('No se pudo completar')
  })
})
