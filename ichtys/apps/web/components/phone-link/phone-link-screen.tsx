'use client'

import { useEffect, useState } from 'react'
import { PhoneConsentPanel } from './phone-consent-panel'
import { PhoneMicPanel } from './phone-mic-panel'
import { fetchPhoneLinkRedeem, PhoneScreenFetchError, type PhoneLinkRedeemResponse } from '../../lib/phone-links/phone-screen-api'
import { PHONE_SCREEN_MESSAGES, phoneLinkScreenError } from '../../lib/phone-links/phone-screen-errors'
import type { DictationGuide } from '../../lib/phone-links/dictation-guide'

export interface PhoneLinkScreenProps {
  token: string
  fetchImpl?: typeof fetch
  /** Guía de la visita (cargada en el servidor): llega solo al modo micrófono. */
  guide?: DictationGuide | null
}

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; data: PhoneLinkRedeemResponse }

export function PhoneLinkScreen({ token, fetchImpl = fetch, guide = null }: PhoneLinkScreenProps) {
  const [state, setState] = useState<LoadState>({ kind: 'loading' })

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const data = await fetchPhoneLinkRedeem(token, fetchImpl)
        if (!cancelled) setState({ kind: 'ready', data })
      } catch (err) {
        if (cancelled) return
        if (err instanceof PhoneScreenFetchError) {
          const message =
            err.code === 'network' ? PHONE_SCREEN_MESSAGES.offline : phoneLinkScreenError(err.code, err.retryAfterSeconds)
          setState({ kind: 'error', message })
        } else {
          setState({ kind: 'error', message: PHONE_SCREEN_MESSAGES.offline })
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [token, fetchImpl])

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col px-4 py-6">
      {state.kind === 'loading' ? (
        <p className="text-lg text-alphi-muted">{PHONE_SCREEN_MESSAGES.loading}</p>
      ) : null}
      {state.kind === 'error' ? (
        <p className="text-lg font-semibold text-alphi-rose" role="alert">
          {state.message}
        </p>
      ) : null}
      {state.kind === 'ready' && state.data.purpose === 'mic' ? (
        <PhoneMicPanel token={token} fetchImpl={fetchImpl} guide={guide} />
      ) : null}
      {state.kind === 'ready' && state.data.purpose === 'consent' && state.data.consent ? (
        <PhoneConsentPanel
          token={token}
          text={state.data.consent.text}
          version={state.data.consent.version}
          fetchImpl={fetchImpl}
        />
      ) : null}
      {state.kind === 'ready' && state.data.purpose === 'consent' && !state.data.consent ? (
        <p className="text-lg font-semibold text-alphi-rose" role="alert">
          {phoneLinkScreenError('consent_text_changed')}
        </p>
      ) : null}
    </main>
  )
}