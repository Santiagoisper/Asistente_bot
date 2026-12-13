/**
 * @vitest-environment happy-dom
 */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DictationPanel } from '../dictation-panel'
import {
  PHONE_POLL_INTERVAL_MS,
  PHONE_POLL_MAX_ATTEMPTS,
  PhoneMicError,
  resolvePhoneLinkUrl,
  type PhoneLinkStatus,
} from '../phone-mic-client'
import { DICTATION_MODEL, type TranscriberEvent } from '../../../lib/dictation/protocol'

interface SimulatedLink {
  linkId: string
  studyId: string
  subjectId: string
  token: string
  purpose: string
  expiresAt: string
  status: PhoneLinkStatus
  audioBytes: Uint8Array | null
  audioMime: string | null
  consumed: boolean
}

/**
 * Servidor simulado contra el CONTRATO ÚNICO (brief TELEFONO-QR-20261211):
 * 1) POST /api/studies/[id]/subjects/[subjectId]/phone-links
 * 5) GET  /api/studies/[id]/subjects/[subjectId]/phone-links/[linkId]
 * 6) GET  /api/studies/[id]/subjects/[subjectId]/phone-links/[linkId]/payload
 * 7) DELETE /api/studies/[id]/subjects/[subjectId]/phone-links/[linkId]
 */
class SimulatedPhoneServer {
  readonly links = new Map<string, SimulatedLink>()
  readonly requests: Array<{ method: string; url: string; body?: string }> = []
  private seq = 0
  ttlMs = 10 * 60_000

  readonly fetchImpl: typeof fetch = async (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const method = (init?.method ?? 'GET').toUpperCase()
    const bodyText = typeof init?.body === 'string' ? init.body : undefined
    this.requests.push({ method, url: rawUrl, ...(bodyText !== undefined ? { body: bodyText } : {}) })

    // Ninguna llamada puede ir a un tercero ni a una ruta fuera del contrato.
    const parsed = new URL(rawUrl, 'https://app.ichtys.test')
    if (parsed.origin !== 'https://app.ichtys.test') {
      throw new Error(`Llamada inesperada a tercero: ${rawUrl}`)
    }

    const createMatch = parsed.pathname.match(/^\/api\/studies\/([^/]+)\/subjects\/([^/]+)\/phone-links$/)
    if (createMatch && method === 'POST') {
      const studyId = decodeURIComponent(createMatch[1]!)
      const subjectId = decodeURIComponent(createMatch[2]!)
      const payload = bodyText ? (JSON.parse(bodyText) as { purpose?: string }) : {}
      if (payload.purpose !== 'mic') {
        return new Response(JSON.stringify({ error: 'invalid_purpose' }), { status: 400 })
      }
      this.seq += 1
      const linkId = `link-${this.seq}`
      const token = `tok-${this.seq}-secret32bytes`
      const expiresAt = new Date(Date.now() + this.ttlMs).toISOString()
      this.links.set(linkId, {
        linkId,
        studyId,
        subjectId,
        token,
        purpose: 'mic',
        expiresAt,
        status: 'pending',
        audioBytes: null,
        audioMime: null,
        consumed: false,
      })
      return new Response(JSON.stringify({ linkId, url: `/m/${token}`, expiresAt }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const statusMatch = parsed.pathname.match(/^\/api\/studies\/([^/]+)\/subjects\/([^/]+)\/phone-links\/([^/]+)$/)
    if (statusMatch) {
      const studyId = decodeURIComponent(statusMatch[1]!)
      const subjectId = decodeURIComponent(statusMatch[2]!)
      const linkId = decodeURIComponent(statusMatch[3]!)
      const link = this.links.get(linkId)
      if (!link || link.studyId !== studyId || link.subjectId !== subjectId) {
        return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 })
      }
      if (method === 'DELETE') {
        link.status = 'revoked'
        return new Response(null, { status: 204 })
      }
      if (method === 'GET') {
        if (link.status === 'pending' && Date.now() >= Date.parse(link.expiresAt)) {
          link.status = 'expired'
        }
        return new Response(
          JSON.stringify({
            status: link.status,
            hasPayload: link.audioBytes !== null && !link.consumed && link.status === 'received',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
    }

    const payloadMatch = parsed.pathname.match(
      /^\/api\/studies\/([^/]+)\/subjects\/([^/]+)\/phone-links\/([^/]+)\/payload$/,
    )
    if (payloadMatch && method === 'GET') {
      const studyId = decodeURIComponent(payloadMatch[1]!)
      const subjectId = decodeURIComponent(payloadMatch[2]!)
      const linkId = decodeURIComponent(payloadMatch[3]!)
      const link = this.links.get(linkId)
      if (!link || link.studyId !== studyId || link.subjectId !== subjectId || !link.audioBytes) {
        return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 })
      }
      if (link.consumed) {
        return new Response(JSON.stringify({ error: 'already_consumed' }), { status: 409 })
      }
      if (link.status === 'expired') {
        return new Response(JSON.stringify({ error: 'expired' }), { status: 410 })
      }
      link.consumed = true
      link.status = 'consumed'
      const bytes = link.audioBytes
      link.audioBytes = null
      return new Response(Buffer.from(bytes), {
        status: 200,
        headers: { 'Content-Type': link.audioMime ?? 'audio/webm' },
      })
    }

    return new Response(JSON.stringify({ error: 'unhandled' }), { status: 404 })
  }

  deliverAudioFromPhone(linkId: string, bytes: Uint8Array, mime = 'audio/webm') {
    const link = this.links.get(linkId)
    if (!link) throw new Error(`Missing link ${linkId}`)
    link.audioBytes = bytes
    link.audioMime = mime
    link.status = 'received'
  }
}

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
  async decodeAudioData(): Promise<AudioBuffer> {
    const samples = new Float32Array(16_000).fill(0.25)
    return {
      duration: 1,
      sampleRate: 16_000,
      numberOfChannels: 1,
      length: samples.length,
      getChannelData: () => samples,
      copyFromChannel: vi.fn(),
      copyToChannel: vi.fn(),
    } as AudioBuffer
  }
  async close(): Promise<void> {}
}

let container: HTMLDivElement
let root: Root
let server: SimulatedPhoneServer
let workerCalls: Array<{ scriptUrl: string; message: { type: string; segments: Array<[number, number]> } }>

const originalFetch = globalThis.fetch
const originalAudioContext = globalThis.AudioContext
const originalWorker = globalThis.Worker
const originalMediaDevices = navigator.mediaDevices
const originalMediaRecorder = globalThis.MediaRecorder

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-11T12:00:00.000Z'))
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  window.history.replaceState({}, '', 'http://localhost:3000/studies/study-1/subjects/sub-1')

  server = new SimulatedPhoneServer()
  workerCalls = []
  globalThis.fetch = server.fetchImpl
  Object.defineProperty(globalThis, 'AudioContext', {
    configurable: true,
    writable: true,
    value: FakeAudioContext,
  })

  class FakeWorker {
    onmessage: ((event: MessageEvent<TranscriberEvent>) => void) | null = null
    onerror: ((event: ErrorEvent) => void) | null = null
    private readonly scriptUrl: string

    constructor(url: string | URL) {
      this.scriptUrl = typeof url === 'string' ? url : url.toString()
    }

    postMessage(data: { type: string; segments: Array<[number, number]> }) {
      workerCalls.push({ scriptUrl: this.scriptUrl, message: data })
      queueMicrotask(() => {
        this.onmessage?.({
          data: {
            type: 'result',
            device: 'wasm',
            text: 'Motivo de consulta: control programado.',
            segmentTexts: ['Motivo de consulta: control programado.'],
          },
        } as MessageEvent<TranscriberEvent>)
      })
    }

    terminate() {}
  }

  Object.defineProperty(globalThis, 'Worker', {
    configurable: true,
    writable: true,
    value: FakeWorker,
  })

  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  globalThis.fetch = originalFetch
  Object.defineProperty(globalThis, 'AudioContext', {
    configurable: true,
    writable: true,
    value: originalAudioContext,
  })
  Object.defineProperty(globalThis, 'Worker', {
    configurable: true,
    writable: true,
    value: originalWorker,
  })
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: originalMediaDevices,
  })
  Object.defineProperty(globalThis, 'MediaRecorder', {
    configurable: true,
    writable: true,
    value: originalMediaRecorder,
  })
  vi.useRealTimers()
})

function renderPanel(props: Partial<React.ComponentProps<typeof DictationPanel>> = {}) {
  const onDraft = vi.fn()
  const onDiscard = vi.fn()
  act(() => {
    root.render(
      <DictationPanel
        subjectCode="ENSAYO-008"
        studyId="study-1"
        subjectId="sub-1"
        onDraft={onDraft}
        onDiscard={onDiscard}
        resetSignal={0}
        {...props}
      />,
    )
  })
  return { onDraft, onDiscard }
}

const findButton = (text: string) =>
  [...container.querySelectorAll('button')].find((candidate) => (candidate.textContent ?? '').includes(text)) as
    | HTMLButtonElement
    | undefined

const phoneStatusText = () => container.querySelector('[data-phone-phase]')?.textContent ?? ''
const countdownText = () => container.querySelector('[aria-label="Dictado desde el teléfono"] [role="timer"]')?.textContent ?? ''

async function flushMicrotasks(rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

async function openPhoneQr() {
  act(() => {
    findButton('Usar teléfono')!.click()
  })
  expect(container.textContent).toContain('Vas a grabar desde el teléfono en el sujeto ENSAYO-008')
  act(() => {
    findButton('Es ENSAYO-008, mostrar el código QR')!.click()
  })
  await flushMicrotasks()
}

describe('DictationPanel — usar teléfono por QR y ajustes del micrófono', () => {
  it('flujo completo: POST purpose mic, QR local sin terceros, cuenta regresiva, polling cada 2 s, estados esperando → recibiendo → listo, GET payload y transcripción existente', async () => {
    const { onDraft } = renderPanel()
    await openPhoneQr()

    // 1. POST del contrato con purpose 'mic' y sin enviar la URL del QR a ningún tercero.
    expect(server.requests).toHaveLength(1)
    expect(server.requests[0]).toEqual({
      method: 'POST',
      url: '/api/studies/study-1/subjects/sub-1/phone-links',
      body: JSON.stringify({ purpose: 'mic' }),
    })

    // 2. QR dibujado localmente como SVG inline (sin <img> externo ni fetch a terceros).
    const qrSvg = container.querySelector('svg[role="img"][aria-label="Código QR para grabar desde el teléfono"]')
    expect(qrSvg).not.toBeNull()
    expect(qrSvg?.querySelector('path')?.getAttribute('d')).toMatch(/^M\d+,\d+/)
    expect(container.querySelectorAll('img')).toHaveLength(0)

    // 3. Estado esperando + cuenta regresiva.
    expect(phoneStatusText().toLowerCase()).toContain('esperando')
    expect(countdownText()).toBe('Vence en 10:00')

    // Antes de 2 s no consulta; la cuenta regresiva baja segundo a segundo.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    expect(countdownText()).toBe('Vence en 9:59')
    expect(server.requests).toHaveLength(1)

    // A los 2 s consulta GET estado (#1).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    expect(countdownText()).toBe('Vence en 9:58')
    expect(server.requests.filter((r) => r.method === 'GET')).toHaveLength(1)
    expect(server.requests[1]!.url).toBe('/api/studies/study-1/subjects/sub-1/phone-links/link-1')

    // A los 4 s consulta GET estado (#2).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PHONE_POLL_INTERVAL_MS)
    })
    expect(server.requests.filter((r) => r.method === 'GET')).toHaveLength(2)

    // El teléfono sube el audio en el servidor simulado; antes de resolver payload se ve "recibiendo".
    const fakeAudioBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])
    server.deliverAudioFromPhone('link-1', fakeAudioBytes, 'audio/webm')

    let releasePayload!: () => void
    const originalFetchImpl = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.endsWith('/payload')) {
        await new Promise<void>((resolve) => {
          releasePayload = resolve
        })
      }
      return originalFetchImpl(input, init)
    }

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PHONE_POLL_INTERVAL_MS)
    })
    expect(phoneStatusText().toLowerCase()).toContain('recibiendo')

    releasePayload()
    await flushMicrotasks(8)

    // Luego de recibir el payload pasa a estado "listo" y entrega el Blob al flujo existente (audio.ts + transcriber.worker.ts).
    expect(phoneStatusText().toLowerCase()).toContain('listo')
    expect(workerCalls).toHaveLength(1)
    expect(workerCalls[0]!.scriptUrl).toContain('transcriber.worker')
    expect(workerCalls[0]!.message.type).toBe('transcribe')
    expect(workerCalls[0]!.message.segments.length).toBe(1)

    expect(onDraft).toHaveBeenCalledTimes(1)
    const [draft, source, recording] = onDraft.mock.calls[0]!
    expect(draft.text).toContain('Motivo de la visita: Control programado.')
    expect(source.model).toBe(DICTATION_MODEL)
    expect(source.confirmedSubjectCode).toBe('ENSAYO-008')
    expect(recording).not.toBeNull()
    expect(recording!.blob.size).toBe(fakeAudioBytes.byteLength)
    expect(recording!.blob.type).toBe('audio/webm')

    // No vuelve a consultar polling después de consumir el payload.
    const countAfterReady = server.requests.length
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PHONE_POLL_INTERVAL_MS * 3)
    })
    expect(server.requests.length).toBe(countAfterReady)
  })

  it('si el enlace vence en el servidor, detiene el polling y lo avisa', async () => {
    renderPanel()
    await openPhoneQr()

    server.links.get('link-1')!.status = 'expired'
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PHONE_POLL_INTERVAL_MS)
    })
    await flushMicrotasks()

    expect(container.textContent).toContain('El enlace venció')
    expect(findButton('Generar otro código')).toBeDefined()
    const requestsAtExpiry = server.requests.length

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PHONE_POLL_INTERVAL_MS * 3)
    })
    expect(server.requests.length).toBe(requestsAtExpiry)
  })

  it('cuando la cuenta regresiva llega a cero, detiene las consultas y avisa que venció', async () => {
    server.ttlMs = 3_000
    renderPanel()
    await openPhoneQr()

    expect(countdownText()).toBe('Vence en 0:03')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000)
    })
    await flushMicrotasks()

    expect(container.textContent).toContain('El enlace venció')
    const countAtZero = server.requests.length
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PHONE_POLL_INTERVAL_MS * 3)
    })
    expect(server.requests.length).toBe(countAtZero)
  })

  it('si el enlace se revoca en el servidor, detiene el polling y lo avisa', async () => {
    renderPanel()
    await openPhoneQr()

    server.links.get('link-1')!.status = 'revoked'
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PHONE_POLL_INTERVAL_MS)
    })
    await flushMicrotasks()

    expect(container.textContent).toContain('El enlace fue revocado')
    const requestsAtRevoke = server.requests.length

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PHONE_POLL_INTERVAL_MS * 3)
    })
    expect(server.requests.length).toBe(requestsAtRevoke)
  })

  it('cancelar desde la computadora revoca el enlace (DELETE) y deja de consultar', async () => {
    renderPanel()
    await openPhoneQr()

    act(() => {
      findButton('Cancelar enlace')!.click()
    })
    await flushMicrotasks()

    expect(server.requests.some((r) => r.method === 'DELETE' && r.url.endsWith('/phone-links/link-1'))).toBe(true)
    expect(server.links.get('link-1')!.status).toBe('revoked')
    expect(container.querySelector('[aria-label="Dictado desde el teléfono"]')).toBeNull()
  })

  it('respeta el tope de consultas aunque el enlace tenga vencimiento más largo', async () => {
    server.ttlMs = 30 * 60_000
    renderPanel()
    await openPhoneQr()

    for (let i = 0; i < PHONE_POLL_MAX_ATTEMPTS + 5; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(PHONE_POLL_INTERVAL_MS)
      })
    }
    await flushMicrotasks()

    const statusPolls = server.requests.filter(
      (r) => r.method === 'GET' && r.url === '/api/studies/study-1/subjects/sub-1/phone-links/link-1',
    )
    expect(statusPolls).toHaveLength(PHONE_POLL_MAX_ATTEMPTS)
    expect(container.textContent).toContain('tiempo máximo de espera')
  })

  it('rechaza por causa exacta un enlace que apunta fuera del sitio', () => {
    expect(() => resolvePhoneLinkUrl('https://evil.example/m/tok', 'https://app.ichtys.test')).toThrowError(
      new PhoneMicError('invalid_response', 'El servidor devolvió un enlace fuera de este sitio.'),
    )
    expect(() => resolvePhoneLinkUrl('javascript:alert(1)', 'https://app.ichtys.test')).toThrowError(PhoneMicError)
    expect(() => resolvePhoneLinkUrl('/api/studies/private', 'https://app.ichtys.test')).toThrowError(
      new PhoneMicError('invalid_response', 'El servidor devolvió una ruta de enlace inválida.'),
    )
    expect(() => resolvePhoneLinkUrl('/m/tok123?redirect=other', 'https://app.ichtys.test')).toThrowError(
      new PhoneMicError('invalid_response', 'El servidor devolvió una ruta de enlace inválida.'),
    )
    expect(resolvePhoneLinkUrl('/m/tok123', 'https://app.ichtys.test')).toBe('https://app.ichtys.test/m/tok123')
  })

  it('grabación del navegador: pide autoGainControl en false para no amplificar voces lejanas', async () => {
    const fakeStream = {
      getTracks: () => [{ stop: vi.fn() }],
    }
    const getUserMedia = vi.fn().mockResolvedValue(fakeStream)
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    })

    class FakeMediaRecorder {
      static isTypeSupported = () => false
      readonly stream: MediaStream
      state: RecordingState = 'inactive'
      mimeType = 'audio/webm'
      ondataavailable: ((event: BlobEvent) => void) | null = null
      onstop: (() => void) | null = null
      constructor(stream: MediaStream) {
        this.stream = stream
      }
      start() {
        this.state = 'recording'
      }
      stop() {
        this.state = 'inactive'
        this.onstop?.()
      }
    }
    Object.defineProperty(globalThis, 'MediaRecorder', {
      configurable: true,
      writable: true,
      value: FakeMediaRecorder,
    })

    renderPanel()
    act(() => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Grabar el dictado"]')!.click()
    })
    act(() => {
      findButton('Es ENSAYO-008, empezar a grabar')!.click()
    })
    await flushMicrotasks()

    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: false,
      },
    })
  })
})
