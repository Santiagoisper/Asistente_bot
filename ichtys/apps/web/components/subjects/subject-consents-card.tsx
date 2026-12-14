'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  createPhoneMicLink,
  formatCountdown,
  getPhoneLinkStatus,
  PHONE_POLL_INTERVAL_MS,
  remainingSecondsUntil,
  revokePhoneLink,
  type PhoneMicLink,
} from './phone-mic-client'
import { PhoneQrCode } from './phone-qr-code'
import {
  fetchSubjectConsents,
  subjectConsentsErrorMessage,
  type SubjectConsentView,
} from '../../lib/subjects/subject-consents-client'
import { formatDateTime } from '../../lib/os/date-time'

/**
 * La tarjeta de constancias de la cabina del sujeto (diseño v2 aprobado:
 * briefs/TELEFONO-QR-CONSTANCIA-DISENO-v2-20261212.md).
 *
 * - Botón «Consentimiento por teléfono»: abre el QR con su vencimiento a la
 *   vista y muestra el estado (esperando / recibida). Al llegar la constancia,
 *   la lista se actualiza sola.
 * - La lista es de solo lectura: fecha, versión, huella abreviada, el trazo
 *   dibujado y «Ver texto leído». La fila de la base es inmutable (migración
 *   0033); acá no se edita ni se borra nada.
 * - Términos (R7): siempre «constancia de lectura y conformidad»; el otro
 *   término del marco normativo no aparece en pantalla.
 */

const CONSENTS_LEGEND = 'Registro de lectura y conformidad del texto vigente; su validez la define Calidad.'

type LinkPhase = 'creating' | 'waiting' | 'received' | 'expired' | 'error'

interface ConsentSession {
  link: PhoneMicLink | null
  phase: LinkPhase
  error: string | null
}

export interface SubjectConsentsCardProps {
  studyId: string
  subjectId: string
  /** Hora del centro (la de la organización): la fecha de una constancia se muestra en ella, en 24 horas. */
  timeZone: string
}

/** El trazo del dedo, dibujado y nada más: sin edición ni descarga (diseño v2). */
function ConsentStrokeDrawing({ strokes, canvas }: { strokes: SubjectConsentView['strokes']; canvas: SubjectConsentView['canvas'] }) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const width = 260
    const height = canvas.w > 0 ? Math.round((width * canvas.h) / canvas.w) : 160
    element.width = width
    element.height = height
    const context = element.getContext('2d')
    if (!context) return
    context.clearRect(0, 0, width, height)
    // Los puntos están en el tamaño del teléfono (canvas.w × canvas.h): se reducen al de la tarjeta.
    // Sin esto el trazo sale recortado, como con zoom, en cualquier teléfono más ancho que la tarjeta.
    if (canvas.w > 0) context.scale(width / canvas.w, width / canvas.w)
    context.strokeStyle = '#0f172a'
    context.lineWidth = canvas.w > 0 ? (2 * canvas.w) / width : 2
    context.lineCap = 'round'
    context.lineJoin = 'round'
    for (const stroke of strokes) {
      if (stroke.length === 0) continue
      context.beginPath()
      context.moveTo(stroke[0]!.x, stroke[0]!.y)
      for (const point of stroke.slice(1)) context.lineTo(point.x, point.y)
      context.stroke()
    }
  }, [strokes, canvas])
  return (
    <canvas
      ref={ref}
      aria-label="Trazo registrado en la pantalla del teléfono"
      className="h-auto w-[260px] max-w-full rounded border border-alphi-line bg-alphi-surface pointer-events-none select-none"
    />
  )
}

function ConsentEntry({ consent, timeZone }: { consent: SubjectConsentView; timeZone: string }) {
  const [showText, setShowText] = useState(false)
  const recorded = new Date(consent.recordedAt).getTime()
  const received = new Date(consent.receivedAt).getTime()
  // La hora que vale es la del servidor; la del teléfono solo si difiere (diseño v2).
  const showsPhoneTime = Number.isFinite(recorded) && Number.isFinite(received) && Math.abs(received - recorded) >= 1000
  return (
    <li className="space-y-2 rounded border border-alphi-line bg-alphi-surface p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-semibold text-alphi-ink">{formatDateTime(consent.receivedAt, timeZone)}</span>
        <span className="text-xs text-alphi-inkmuted">
          Versión {consent.version} · huella {consent.textSha256.slice(0, 12)}…
        </span>
      </div>
      {showsPhoneTime ? (
        <p className="text-xs text-alphi-inkmuted">Hora del teléfono al registrar: {formatDateTime(consent.recordedAt, timeZone)}</p>
      ) : null}
      <ConsentStrokeDrawing strokes={consent.strokes} canvas={consent.canvas} />
      <button
        type="button"
        onClick={() => setShowText((value) => !value)}
        className="text-sm font-medium text-alphi-accent underline underline-offset-2"
        aria-expanded={showText}
      >
        {showText ? 'Ocultar texto leído' : 'Ver texto leído'}
      </button>
      {showText ? <p className="whitespace-pre-line rounded bg-alphi-band p-2 text-sm text-alphi-ink">{consent.text}</p> : null}
    </li>
  )
}

export function SubjectConsentsCard({ studyId, subjectId, timeZone }: SubjectConsentsCardProps) {
  const [consents, setConsents] = useState<SubjectConsentView[] | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [session, setSession] = useState<ConsentSession | null>(null)
  const [countdown, setCountdown] = useState(0)
  const pollSeqRef = useRef(0)

  const refresh = useCallback(
    async (fetchImpl?: typeof fetch) => {
      try {
        const list = await fetchSubjectConsents({ studyId, subjectId, fetchImpl })
        setConsents(list)
        setListError(null)
      } catch {
        setListError(subjectConsentsErrorMessage('network'))
      }
    },
    [studyId, subjectId],
  )

  useEffect(() => {
    void refresh()
  }, [refresh])

  // El estado del enlace se consulta cada tanto; al llegar la constancia, la lista sola.
  useEffect(() => {
    if (!session || session.phase !== 'waiting' || !session.link) return
    const link = session.link
    const seq = ++pollSeqRef.current
    const timer = setInterval(() => {
      void (async () => {
        try {
          const status = await getPhoneLinkStatus({ studyId, subjectId, linkId: link.linkId })
          if (pollSeqRef.current !== seq) return
          if (status.status === 'received') {
            setSession((current) => (current?.link?.linkId === link.linkId ? { ...current, phase: 'received' } : current))
            void refresh()
          } else if (status.status === 'expired' || status.status === 'revoked' || status.status === 'consumed') {
            setSession((current) => (current?.link?.linkId === link.linkId ? { ...current, phase: 'expired' } : current))
          }
        } catch {
          // Un error de consulta aislado no corta la espera; el enlace sigue su curso.
        }
      })()
    }, PHONE_POLL_INTERVAL_MS)
    return () => {
      pollSeqRef.current += 1
      clearInterval(timer)
    }
  }, [session, studyId, subjectId, refresh])

  // Vencimiento del QR a la vista (diseño v2): cuenta atrás mientras se espera.
  useEffect(() => {
    if (!session || session.phase !== 'waiting' || !session.link) return
    const link = session.link
    setCountdown(remainingSecondsUntil(link.expiresAt))
    const timer = setInterval(() => {
      const left = remainingSecondsUntil(link.expiresAt)
      setCountdown(left)
      if (left <= 0) setSession((current) => (current ? { ...current, phase: 'expired' } : current))
    }, 1000)
    return () => clearInterval(timer)
  }, [session])

  const start = useCallback(async () => {
    setSession({ link: null, phase: 'creating', error: null })
    try {
      const link = await createPhoneMicLink({ studyId, subjectId, origin: window.location.origin, purpose: 'consent' })
      setSession({ link, phase: 'waiting', error: null })
    } catch {
      setSession({ link: null, phase: 'error', error: 'No se pudo generar el código para el teléfono. Probá de nuevo.' })
    }
  }, [studyId, subjectId])

  const close = useCallback(() => {
    const active = session?.phase === 'waiting' ? (session.link?.linkId ?? null) : null
    pollSeqRef.current += 1
    setSession(null)
    if (active) void revokePhoneLink({ studyId, subjectId, linkId: active })
  }, [session, studyId, subjectId])

  return (
    <section className="space-y-3 rounded-lg border border-alphi-line bg-alphi-surface p-4" aria-label="Constancias de lectura y conformidad">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-b-section uppercase tracking-wide text-alphi-inkmuted">Constancia de lectura y conformidad</h3>
        {session?.phase === 'waiting' ? (
          <button type="button" onClick={close} className="b-btn b-btn-s b-btn-secondary">
            Cerrar
          </button>
        ) : (
          <button type="button" onClick={() => void start()} className="b-btn b-btn-s b-btn-secondary" disabled={session?.phase === 'creating'}>
            {session?.phase === 'creating' ? 'Generando código…' : 'Consentimiento por teléfono'}
          </button>
        )}
      </div>

      {session?.phase === 'waiting' && session.link ? (
        <div className="space-y-2 rounded border border-alphi-line bg-alphi-band p-3">
          <p className="text-sm font-medium text-alphi-ink">
            Esperando el teléfono… vence en {formatCountdown(countdown)}
          </p>
          <PhoneQrCode value={session.link.qrUrl} size={180} label="Código QR para la constancia por teléfono" />
        </div>
      ) : null}
      {session?.phase === 'received' ? (
        <div className="space-y-2 rounded border border-alphi-accent bg-alphi-band p-3">
          <p className="text-sm font-semibold text-alphi-accent" role="status">
            Recibida. Ya queda guardada.
          </p>
          <button type="button" onClick={() => setSession(null)} className="b-btn b-btn-s b-btn-secondary">
            Listo
          </button>
        </div>
      ) : null}
      {session?.phase === 'error' ? (
        <div className="space-y-2 rounded border border-alphi-line bg-alphi-band p-3">
          <p className="text-sm font-medium text-alphi-danger" role="alert">{session.error}</p>
          <button type="button" onClick={() => setSession(null)} className="b-btn b-btn-s b-btn-secondary">
            Cerrar
          </button>
        </div>
      ) : null}
      {session?.phase === 'expired' ? (
        <div className="space-y-2 rounded border border-alphi-line bg-alphi-band p-3">
          <p className="text-sm font-medium text-alphi-ink">El código venció sin recibir la constancia.</p>
          <button type="button" onClick={() => setSession(null)} className="b-btn b-btn-s b-btn-secondary">
            Cerrar
          </button>
        </div>
      ) : null}

      {listError ? <p className="text-sm text-alphi-danger" role="alert">{listError}</p> : null}
      {consents === null && !listError ? <p className="text-sm text-alphi-inkmuted">Cargando…</p> : null}
      {consents !== null && consents.length === 0 ? <p className="text-sm text-alphi-inkmuted">Sin constancia registrada.</p> : null}
      {consents !== null && consents.length > 0 ? (
        <ul className="space-y-3">
          {consents.map((consent) => (
            <ConsentEntry key={consent.id} consent={consent} timeZone={timeZone} />
          ))}
        </ul>
      ) : null}
      <p className="text-xs text-alphi-inkmuted">{CONSENTS_LEGEND}</p>
    </section>
  )
}
