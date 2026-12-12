'use client'

import { useCallback, useRef, useState } from 'react'
import { useMicLevel } from '../../lib/dictation/use-mic-level'
import { PHONE_MIC_MEDIA_CONSTRAINTS } from '../../lib/phone-links/phone-mic-constraints'
import { PhoneScreenFetchError, uploadPhoneMicAudio } from '../../lib/phone-links/phone-screen-api'
import { PHONE_SCREEN_MESSAGES, phoneLinkScreenError } from '../../lib/phone-links/phone-screen-errors'

const BARS = 5

export interface PhoneMicPanelProps {
  token: string
  fetchImpl?: typeof fetch
}

/** Modo micrófono del QR: distancia, grabar/parar con nivel, POST .../audio. */
export function PhoneMicPanel({ token, fetchImpl = fetch }: PhoneMicPanelProps) {
  const [phase, setPhase] = useState<'idle' | 'recording' | 'uploading' | 'done'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const level = useMicLevel(phase === 'recording' ? stream : null)
  const lit = Math.round(Math.max(0, Math.min(1, level)) * BARS)

  const stopTracks = useCallback((media: MediaStream) => {
    media.getTracks().forEach((track) => track.stop())
  }, [])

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
      chunksRef.current = []
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data)
      }
      recorder.onstop = () => {
        stopTracks(media)
        setStream(null)
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' })
        void sendAudio(blob)
      }
      recorderRef.current = recorder
      recorder.start(500)
      setStream(media)
      setPhase('recording')
    } catch {
      setError(PHONE_SCREEN_MESSAGES.micDenied)
      setPhase('idle')
    }
  }

  const stopRecording = () => {
    const recorder = recorderRef.current
    if (!recorder || recorder.state === 'inactive') return
    recorder.stop()
    recorderRef.current = null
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

      {error ? (
        <p className="text-base font-semibold text-alphi-rose" role="alert">
          {error}
        </p>
      ) : null}

      <div className="flex flex-col items-center gap-4">
        {phase === 'recording' ? (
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
            <p className="text-lg font-bold text-alphi-rose">Grabando…</p>
          </div>
        ) : null}

        <button
          type="button"
          disabled={phase === 'uploading'}
          onClick={() => {
            if (phase === 'recording') stopRecording()
            else void startRecording()
          }}
          aria-label={phase === 'recording' ? 'Parar y enviar' : 'Grabar'}
          className="flex h-24 w-24 items-center justify-center rounded-full bg-alphi-navy text-lg font-bold text-white shadow-alphi-panel transition-colors hover:bg-alphi-navydim focus-visible:outline-solid focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-alphi-teal disabled:cursor-wait disabled:opacity-60"
        >
          {phase === 'uploading' ? '…' : phase === 'recording' ? 'Parar' : 'Grabar'}
        </button>
        <p className="text-center text-sm text-alphi-muted">
          {phase === 'uploading' ? 'Enviando audio…' : phase === 'recording' ? 'Tocá Parar cuando termines.' : 'Tocá Grabar y hablá con claridad.'}
        </p>
      </div>
    </div>
  )
}