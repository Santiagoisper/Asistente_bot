/**
 * @vitest-environment happy-dom
 */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * El teléfono con pausas: el médico pregunta, pausa mientras el paciente responde, sigue. Todo
 * queda en UN solo archivo (el MISMO MediaRecorder con pause/resume, nunca cortes), el contador
 * no suma la pausa, y sin pause() nativo la grabación de corrido sigue intacta con aviso.
 */

const uploadMock = vi.fn()
vi.mock('../../../lib/phone-links/phone-screen-api', () => ({
  PhoneScreenFetchError: class extends Error {},
  uploadPhoneMicAudio: async (...args: unknown[]) => uploadMock(...args),
}))
vi.mock('../../../lib/dictation/use-mic-level', () => ({ useMicLevel: () => 0 }))

import { PhoneMicPanel } from '../phone-mic-panel'

class FakeMediaRecorder {
  static instances: FakeMediaRecorder[] = []
  static isTypeSupported = () => false
  static withPause = true
  stream: MediaStream
  state: RecordingState = 'inactive'
  mimeType = 'audio/webm'
  pausedCalls = 0
  resumedCalls = 0
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  constructor(stream: MediaStream) {
    this.stream = stream
    // Sin soporte nativo: el método ni existe en la instancia (como un navegador viejo real,
    // que el panel detecta con typeof antes de ofrecer la pausa).
    if (!FakeMediaRecorder.withPause) {
      Object.defineProperty(this, 'pause', { value: undefined })
      Object.defineProperty(this, 'resume', { value: undefined })
    }
    FakeMediaRecorder.instances.push(this)
  }
  start() {
    this.state = 'recording'
  }
  stop() {
    this.state = 'inactive'
    this.onstop?.()
  }
  pause() {
    if (!FakeMediaRecorder.withPause) throw new Error('not supported')
    this.pausedCalls += 1
    this.state = 'paused'
  }
  resume() {
    if (!FakeMediaRecorder.withPause) throw new Error('not supported')
    this.resumedCalls += 1
    this.state = 'recording'
  }
}

const fakeStream = { getTracks: () => [] } as unknown as MediaStream
let container: HTMLDivElement
let root: Root

const findButton = (text: string) =>
  [...container.querySelectorAll('button')].find((candidate) => (candidate.textContent ?? '').includes(text)) as
    | HTMLButtonElement
    | undefined

async function flush(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

async function startRecording(): Promise<void> {
  act(() => findButton('Grabar')!.click())
  await flush()
}

beforeEach(() => {
  vi.useFakeTimers()
  uploadMock.mockReset()
  uploadMock.mockResolvedValue(undefined)
  FakeMediaRecorder.instances = []
  FakeMediaRecorder.withPause = true
  Object.defineProperty(globalThis, 'MediaRecorder', { configurable: true, writable: true, value: FakeMediaRecorder })
  Object.defineProperty(globalThis.navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: async () => fakeStream },
  })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

const timerText = () => container.querySelector('[role="timer"]')?.textContent ?? ''

describe('PhoneMicPanel: pausar y seguir', () => {
  it('pausa el MISMO recorder y el contador no suma la pausa; al seguir, continúa donde estaba', async () => {
    act(() => root.render(<PhoneMicPanel token="tok" />))
    await startRecording()
    await act(async () => {
      vi.advanceTimersByTimeAsync(3000)
    })
    expect(timerText()).toContain('00:03')

    act(() => findButton('Pausar')!.click())
    const recorder = FakeMediaRecorder.instances[0]!
    expect(recorder.pausedCalls).toBe(1)
    expect(timerText()).toContain('En pausa')
    await act(async () => {
      vi.advanceTimersByTimeAsync(5000)
    })
    // La pausa no suma: siguen los 3 segundos grabados.
    expect(timerText()).toContain('00:03')

    act(() => findButton('Seguir')!.click())
    expect(recorder.resumedCalls).toBe(1)
    expect(timerText()).toContain('Grabando')
    await act(async () => {
      vi.advanceTimersByTimeAsync(2000)
    })
    expect(timerText()).toContain('00:05')
  })

  it('todo queda en UN solo archivo: un recorder y un envío, con pausas en el medio', async () => {
    act(() => root.render(<PhoneMicPanel token="tok" />))
    await startRecording()
    act(() => findButton('Pausar')!.click())
    act(() => findButton('Seguir')!.click())
    act(() => findButton('Parar')!.click())
    await flush()
    expect(FakeMediaRecorder.instances).toHaveLength(1)
    expect(uploadMock).toHaveBeenCalledTimes(1)
    expect(uploadMock.mock.calls[0]![0]).toBe('tok')
  })

  it('sin pause() nativo: botón deshabilitado con aviso y la grabación sigue de corrido', async () => {
    FakeMediaRecorder.withPause = false
    act(() => root.render(<PhoneMicPanel token="tok" />))
    await startRecording()
    const pausar = findButton('Pausar')!
    expect(pausar.disabled).toBe(true)
    expect(container.textContent).toContain('Este navegador no permite pausar la grabación')
    // La grabación no se rompe: sigue grabando y Parar funciona.
    act(() => findButton('Parar')!.click())
    await flush()
    expect(uploadMock).toHaveBeenCalledTimes(1)
  })

  it('la guía se marca localmente y el aviso cuando no se pudo cargar', async () => {
    const guide = {
      visitName: 'Visita 2',
      items: [
        { id: 'TA', procedure: 'Tensión arterial', note: null },
        { id: 'ECG', procedure: 'Electrocardiograma', note: 'Falta cargar sexo para decidir.' },
      ],
    }
    act(() => root.render(<PhoneMicPanel token="tok" guide={guide} />))
    expect(container.textContent).toContain('Guía: Visita 2')
    const item = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Tensión arterial'))!
    expect(item.getAttribute('aria-pressed')).toBe('false')
    act(() => item.click())
    expect(item.getAttribute('aria-pressed')).toBe('true')
    expect(container.textContent).toContain('Falta cargar sexo para decidir.')
    expect(container.textContent).toContain('La marca es solo para vos')

    act(() => root.render(<PhoneMicPanel token="tok" guide={null} />))
    expect(container.textContent).toContain('No se pudo cargar la guía de la visita. Podés dictar igual.')
  })
})
