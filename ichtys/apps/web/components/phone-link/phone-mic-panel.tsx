'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useMicLevel } from '../../lib/dictation/use-mic-level'
import { captureLocation } from '../../lib/phone-links/capture-location'
import { PHONE_MIC_MEDIA_CONSTRAINTS } from '../../lib/phone-links/phone-mic-constraints'
import { PhoneScreenFetchError, uploadPhoneLocation, uploadPhoneMicAudio } from '../../lib/phone-links/phone-screen-api'
import { PHONE_SCREEN_MESSAGES, phoneLinkScreenError } from '../../lib/phone-links/phone-screen-errors'
import type { DictationGuide } from '../../lib/phone-links/dictation-guide'

const BARS = 5

/** mm:ss para el contador de tiempo grabado. */
function formatSeconds(total: number): string {
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export interface PhoneMicPanelProps {
  token: string
  fetchImpl?: typeof fetch
  /** Guía de la visita que toca (procedimientos por paciente, #315); null si no se pudo cargar. */
  guide?: DictationGuide | null
}

/**
 * Modo micrófono del QR: distancia, grabar/parar con nivel, POST .../audio.
 * Con pausa para la consulta: el médico pregunta, PAUSA mientras el paciente responde, sigue —
 * y todo queda en UN solo archivo (mismo MediaRecorder con pause()/resume(), como el panel de
 * escritorio; nunca se corta en fragmentos). El contador solo corre grabando: la pausa no suma.
 */
export function PhoneMicPanel({ token, fetchImpl = fetch, guide = null }: PhoneMicPanelProps) {
  const [phase, setPhase] = useState<'idle' | 'recording' | 'paused' | 'uploading' | 'done'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [seconds, setSeconds] = useState(0)
  const [marked, setMarked] = useState<Record<string, boolean>>({})
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  /** Soporte de pause() en ESTE navegador, medido sobre el recorder vivo. */
  const [canPause, setCanPause] = useState(true)
  const level = useMicLevel(phase === 'recording' ? stream : null)
  const lit = Math.round(Math.max(0, Math.min(1, level)) * BARS)

  useEffect(
    () => () => {
      if (timerRef.current) clearInterval(timerRef.current)
    },
    [],
  )

  const stopTimer = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current)
    timerRef.current = null
  }, [])

  const startTimer = useCallback(() => {
    stopTimer()
    timerRef.current = setInterval(() => setSeconds((value) => value + 1), 1000)
  }, [stopTimer])

  const stopTracks = useCallback((media: MediaStream) => {
    media.getTracks().forEach((track) => track.stop())
  }, [])

  /**
   * Evidencia de presencialidad (D26): SOLO al iniciar la grabación, nunca en
   * «Seguir». Va en paralelo con la grabación y es best effort — si no llega,
   * la visita queda «sin dato» de este lado y no pasa nada. Un solo reintento
   * ante fallo de red; después, silencio (sin ruido en pantalla).
   */
  const sendLocationEvidence = async () => {
    const location = await captureLocation()
    const send = async () => {
      try {
        await uploadPhoneLocation(token, location, fetchImpl)
        return true
      } catch {
        return false
      }
    }
    await send()
    await send()
  }

  const startRecording = async () => {
    setError(null)
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        audio: PHONE_MIC_MEDIA_CONSTRAINTS,
      })
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : undefined
      const recorder = new MediaRecorder(media, mimeType ? { mimeType } : undefined)
      // Degradación (D): sin pause()/resume() nativos no se ofrece la pausa, pero la grabación
      // de corrido sigue intacta — el aviso dice qué hacer (parar y volver a empezar).
      const supported = typeof recorder.pause === 'function' && typeof recorder.resume === 'function'
      chunksRef.current = []
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data)
      }
      recorder.onstop = () => {
        stopTracks(media)
        setStream(null)
        // UN solo archivo: los tramos del MISMO recorder, pausas incluidas, en un solo Blob.
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' })
        void sendAudio(blob)
      }
      recorderRef.current = recorder
      setCanPause(supported)
      setSeconds(0)
      setMarked({})
      recorder.start(500)
      setStream(media)
      setPhase('recording')
      startTimer()
      // La evidencia arranca junto con la grabación, sin esperarla ni frenarla.
      void sendLocationEvidence()
    } catch {
      setError(PHONE_SCREEN_MESSAGES.micDenied)
      setPhase('idle')
    }
  }

  const pauseRecording = () => {
    const recorder = recorderRef.current
    if (!recorder || recorder.state !== 'recording') return
    recorder.pause()
    stopTimer()
    setPhase('paused')
  }

  const resumeRecording = () => {
    const recorder = recorderRef.current
    if (!recorder || recorder.state !== 'paused') return
    recorder.resume()
    startTimer()
    setPhase('recording')
  }

  const stopRecording = () => {
    const recorder = recorderRef.current
    if (!recorder || recorder.state === 'inactive') return
    recorder.stop()
    recorderRef.current = null
    stopTimer()
    setPhase('uploading')
  }

  async function sendAudio(blob: Blob) {
    setPhase('uploading')
    setError(null)
    try {
      await uploadPhoneMicAudio(token, blob, fetchImpl)
      setPhase('done')
    } catch (err) {
      if (err instanceof PhoneScreenFetchError) {
        if (err.code === 'network') setError(PHONE_SCREEN_MESSAGES.offline)
        else setError(phoneLinkScreenError(err.code, err.retryAfterSeconds))
      } else {
        setError(PHONE_SCREEN_MESSAGES.offline)
      }
      setPhase('idle')
    }
  }

  if (phase === 'done') {
    return (
      <p className="text-xl font-bold text-alphi-teal" role="status">
        {PHONE_SCREEN_MESSAGES.micReady}
      </p>
    )
  }

  return (
    <div className="space-y-6">
      <p className="rounded-lg bg-alphi-navy/5 px-4 py-3 text-lg font-semibold text-alphi-navy" role="note">
        {PHONE_SCREEN_MESSAGES.distance}
      </p>

      {phase === 'idle' ? (
        <p className="text-sm leading-relaxed text-alphi-muted">{PHONE_SCREEN_MESSAGES.micLocationPurpose}</p>
      ) : null}

      {error ? (
        <p className="text-base font-semibold text-alphi-rose" role="alert">
          {error}
        </p>
      ) : null}

      <div className="flex flex-col items-center gap-4">
        {phase === 'recording' || phase === 'paused' ? (
          <div className="flex flex-col items-center gap-3">
            <span className="flex h-6 items-end gap-1" role="meter" aria-label="Nivel del micrófono" aria-valuemin={0} aria-valuemax={BARS} aria-valuenow={lit}>
              {Array.from({ length: BARS }, (_, index) => (
                <span
                  key={index}
                  className={`w-2 rounded-xs ${index < lit ? 'bg-alphi-rose' : 'bg-alphi-border'}`}
                  style={{ height: `${40 + index * 15}%` }}
                />
              ))}
            </span>
            <p className="text-lg font-bold text-alphi-rose" role="timer" aria-label={phase === 'paused' ? 'Tiempo grabado, en pausa' : 'Tiempo grabado'}>
              {formatSeconds(seconds)} · {phase === 'paused' ? 'En pausa' : 'Grabando…'}
            </p>
          </div>
        ) : null}

        <button
          type="button"
          disabled={phase === 'uploading'}
          onClick={() => {
            if (phase === 'recording' || phase === 'paused') stopRecording()
            else void startRecording()
          }}
          aria-label={phase === 'recording' || phase === 'paused' ? 'Parar y enviar' : 'Grabar'}
          className="flex h-24 w-24 items-center justify-center rounded-full bg-alphi-navy text-lg font-bold text-white shadow-alphi-panel transition-colors hover:bg-alphi-navydim focus-visible:outline-solid focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-alphi-teal disabled:cursor-wait disabled:opacity-60"
        >
          {phase === 'uploading' ? '…' : phase === 'recording' || phase === 'paused' ? 'Parar' : 'Grabar'}
        </button>

        {phase === 'recording' || phase === 'paused' ? (
          <button
            type="button"
            onClick={phase === 'recording' ? pauseRecording : resumeRecording}
            disabled={!canPause}
            aria-label={phase === 'recording' ? 'Pausar la grabación' : 'Seguir grabando'}
            className="flex min-h-11 w-full max-w-72 items-center justify-center gap-2 rounded-2xl border-4 border-alphi-navy px-6 py-3 text-lg font-bold text-alphi-navy hover:bg-alphi-navy/5 focus-visible:outline-solid focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-alphi-teal disabled:cursor-not-allowed disabled:opacity-50"
          >
            {phase === 'recording' ? 'Pausar' : 'Seguir'}
          </button>
        ) : null}

        {!canPause && (phase === 'recording' || phase === 'paused') ? (
          <p className="text-center text-sm font-semibold text-alphi-muted" role="note">
            Este navegador no permite pausar la grabación: sigue grabando de corrido. Si necesitás una pausa, tocá Parar y volvé a empezar.
          </p>
        ) : null}

        <p className="text-center text-sm text-alphi-muted">
          {phase === 'uploading'
            ? 'Enviando audio…'
            : phase === 'recording'
              ? 'Podés pausar mientras el paciente responde: todo queda en un solo audio.'
              : phase === 'paused'
                ? 'La grabación está en pausa: tocá Seguir cuando quieras continuar.'
                : 'Tocá Grabar y hablá con claridad.'}
        </p>
      </div>

      {guide !== null ? (
        <section aria-labelledby="guia-visita" className="space-y-3">
          <h2 id="guia-visita" className="text-lg font-bold text-alphi-navy">
            Guía: {guide.visitName}
          </h2>
          <ul className="flex flex-col gap-2">
            {guide.items.map((item) => {
              const done = marked[item.id] === true
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-pressed={done}
                    onClick={() => setMarked((current) => ({ ...current, [item.id]: !done }))}
                    className="flex min-h-11 w-full items-center gap-3 rounded-xl border border-alphi-border px-4 py-2 text-left focus-visible:outline-solid focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-alphi-teal"
                  >
                    <span
                      aria-hidden="true"
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 ${done ? 'border-alphi-teal bg-alphi-teal text-white' : 'border-alphi-border'}`}
                    >
                      {done ? '✓' : ''}
                    </span>
                    <span className={`flex-1 text-base ${done ? 'text-alphi-muted line-through' : 'font-semibold text-alphi-navy'}`}>
                      {item.procedure}
                    </span>
                  </button>
                  {item.note !== null ? <p className="pl-13 pt-1 text-sm text-alphi-muted">{item.note}</p> : null}
                </li>
              )
            })}
          </ul>
          <p className="text-sm text-alphi-muted">La marca es solo para vos: no cambia lo que se graba ni lo que se envía.</p>
        </section>
      ) : (
        <p className="text-sm text-alphi-muted" role="note">
          No se pudo cargar la guía de la visita. Podés dictar igual.
        </p>
      )}
    </div>
  )
}
