'use client'

import { useState } from 'react'
import { ConsentStrokeCanvas } from './consent-stroke-canvas'
import { captureLocation } from '../../lib/phone-links/capture-location'
import { PhoneScreenFetchError, uploadPhoneConsent, type StrokePoint } from '../../lib/phone-links/phone-screen-api'
import { PHONE_SCREEN_MESSAGES, phoneLinkScreenError } from '../../lib/phone-links/phone-screen-errors'

export interface PhoneConsentPanelProps {
  token: string
  text: string
  version: string
  fetchImpl?: typeof fetch
}

export function PhoneConsentPanel({ token, text, version: _version, fetchImpl = fetch }: PhoneConsentPanelProps) {
  const [accepted, setAccepted] = useState(false)
  const [strokes, setStrokes] = useState<StrokePoint[][]>([])
  const [canvas, setCanvas] = useState({ w: 320, h: 200 })
  const [phase, setPhase] = useState<'edit' | 'uploading' | 'done'>('edit')
  const [error, setError] = useState<string | null>(null)

  const hasStroke = strokes.some((stroke) => stroke.length >= 2)
  const canSend = accepted && hasStroke && phase === 'edit'

  async function send() {
    if (!canSend) return
    setError(null)
    setPhase('uploading')
    try {
      // La captura va ACÁ, tras el gesto de enviar: resuelve siempre (posición o
      // motivo) y nunca bloquea la constancia — la ubicación es solo evidencia (D26).
      const location = await captureLocation()
      await uploadPhoneConsent(token, { accepted: true, location, strokes, canvas }, fetchImpl)
      setPhase('done')
    } catch (err) {
      if (err instanceof PhoneScreenFetchError) {
        if (err.code === 'network') setError(PHONE_SCREEN_MESSAGES.offline)
        else setError(phoneLinkScreenError(err.code, err.retryAfterSeconds))
      } else {
        setError(PHONE_SCREEN_MESSAGES.offline)
      }
      setPhase('edit')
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
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-bold text-alphi-navy">{PHONE_SCREEN_MESSAGES.consentTitle}</h1>
      </header>

      <div className="max-h-64 overflow-y-auto rounded-lg border border-alphi-border bg-white p-4 text-base leading-relaxed text-alphi-navy whitespace-pre-wrap">
        {text}
      </div>

      <label className="flex items-start gap-3 text-lg">
        <input
          type="checkbox"
          className="mt-1 h-6 w-6 shrink-0 accent-alphi-teal"
          checked={accepted}
          disabled={phase === 'uploading'}
          onChange={(event) => setAccepted(event.target.checked)}
        />
        <span>{PHONE_SCREEN_MESSAGES.consentCheckbox}</span>
      </label>

      <p className="text-sm leading-relaxed text-alphi-muted">{PHONE_SCREEN_MESSAGES.consentLocationPurpose}</p>

      <div className="space-y-2">
        <p className="text-sm font-semibold text-alphi-muted">Dibujá su trazo en el recuadro:</p>
        <ConsentStrokeCanvas
          strokes={strokes}
          disabled={phase === 'uploading'}
          onChange={(next, nextCanvas) => {
            setStrokes(next)
            setCanvas(nextCanvas)
          }}
        />
      </div>

      {error ? (
        <p className="text-base font-semibold text-alphi-rose" role="alert">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          disabled={phase === 'uploading' || strokes.length === 0}
          onClick={() => {
            setStrokes([])
            setError(null)
          }}
          className="rounded-lg border border-alphi-border bg-white px-5 py-3 text-base font-semibold text-alphi-navy"
        >
          Borrar
        </button>
        <button
          type="button"
          disabled={!canSend}
          onClick={() => void send()}
          className="flex-1 rounded-lg bg-alphi-navy px-5 py-3 text-base font-bold text-white disabled:opacity-50"
        >
          {phase === 'uploading' ? 'Enviando…' : 'Enviar constancia'}
        </button>
      </div>
    </div>
  )
}