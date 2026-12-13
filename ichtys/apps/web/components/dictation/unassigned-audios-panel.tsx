'use client'

import { useEffect, useRef, useState } from 'react'
import { recordingClock } from '../subjects/record-button'

/** Una grabación sin sujeto tal como la devuelve `/api/dictation-audios/unassigned`. Sin contenido. */
export interface UnassignedAudioItem {
  id: string
  studyName?: string
  take: number
  durationSec: number
  recordedAt: string
  withdrawnAt: string
  expiresAt: string
  available: boolean
  /** `false`: la grabó otra persona; quien mira la ve porque coordina el estudio. Falta en una versión anterior. */
  own?: boolean
}

const day = (iso: string) => new Date(iso).toLocaleDateString('es-AR')

/**
 * Una grabación de la lista. No se descarga sola: se pide cuando la persona toca «Escuchar», y
 * cada pedido queda registrado, igual que la grabación de una evolución.
 */
function UnassignedAudioRow({ audio }: { audio: UnassignedAudioItem }) {
  const [url, setUrl] = useState<string | null>(null)
  const [state, setState] = useState<'idle' | 'loading' | 'expired'>('idle')
  const [problem, setProblem] = useState<string | null>(null)
  const urlRef = useRef<string | null>(null)

  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    },
    [],
  )

  async function listen() {
    setState('loading')
    setProblem(null)
    try {
      const res = await fetch(`/api/dictation-audios/unassigned/${audio.id}`)
      if (res.status === 410) {
        setState('expired')
        return
      }
      if (res.status === 403 || res.status === 404) {
        setProblem('No se puede escuchar: ya no tenés acceso a ese estudio, o la grabación ya no está.')
        setState('idle')
        return
      }
      if (res.status === 429) {
        setProblem('Demasiados pedidos seguidos. Esperá un momento y volvé a intentar.')
        setState('idle')
        return
      }
      if (!res.ok) throw new Error('audio_failed')
      const objectUrl = URL.createObjectURL(await res.blob())
      urlRef.current = objectUrl
      setUrl(objectUrl)
      setState('idle')
    } catch {
      setProblem('No se pudo cargar la grabación.')
      setState('idle')
    }
  }

  const gone = !audio.available || state === 'expired'
  return (
    <li className="rounded-lg border border-alphi-line bg-alphi-surface p-3 text-sm text-alphi-ink">
      <p className="font-semibold">
        Grabación del {day(audio.recordedAt)} · toma {audio.take} · {recordingClock(audio.durationSec)}
        {audio.studyName ? ` · ${audio.studyName}` : ''}
      </p>
      {audio.own === false ? <p className="mt-1 text-xs text-alphi-inkmuted">La grabó otra persona del estudio. La ves porque coordinás el estudio.</p> : null}
      {gone ? (
        <p className="mt-1 text-xs text-alphi-inkmuted">
          Se retiró del sujeto el {day(audio.withdrawnAt)} y se borró al vencer el plazo de conservación ({day(audio.expiresAt)}).
        </p>
      ) : (
        <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-alphi-inkmuted">
          <span>
            Se retiró del sujeto el {day(audio.withdrawnAt)} · se borra el {day(audio.expiresAt)}
          </span>
          {url ? (
            <audio controls src={url} className="h-8 max-w-full" />
          ) : (
            <button type="button" onClick={() => void listen()} disabled={state === 'loading'} className="rounded-sm border border-alphi-line px-2 py-1 font-semibold text-alphi-ink disabled:opacity-50">
              {state === 'loading' ? 'Cargando…' : 'Escuchar'}
            </button>
          )}
          {problem ? (
            <span role="alert" className="text-alphi-danger">
              {problem}
            </span>
          ) : null}
        </div>
      )}
    </li>
  )
}

/**
 * «Grabaciones sin sujeto» (docs/decisions/grabacion-en-sujeto-equivocado.md, D24, punto 3).
 * Cada persona ve las que grabó; quien coordina, también las de su estudio.
 *
 * - `inicio`: aparece solo si hay alguna. Si la lista no se pudo leer lo dice en una línea y
 *   lleva a la página: callar se leería como «no hay», y estas grabaciones vencen.
 * - `page`: dice también cuando no hay ninguna y cuando no se pudo leer.
 */
export function UnassignedAudiosPanel({ variant }: { variant: 'inicio' | 'page' }) {
  const [audios, setAudios] = useState<UnassignedAudioItem[] | null>(null)
  /** La lista llegó al tope: hay grabaciones que no se muestran. */
  const [truncated, setTruncated] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const res = await fetch('/api/dictation-audios/unassigned')
        if (!res.ok) throw new Error('list_failed')
        const data = (await res.json()) as { audios?: UnassignedAudioItem[]; truncated?: boolean }
        if (alive) {
          setAudios(Array.isArray(data.audios) ? data.audios : [])
          setTruncated(data.truncated === true)
        }
      } catch {
        if (alive) setFailed(true)
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  if (failed) {
    if (variant === 'inicio') {
      // Callar sería decir «no tenés ninguna», y estas grabaciones vencen (Architect, #181).
      return (
        <p role="status" className="text-sm text-alphi-inkmuted">
          No se pudo comprobar si tenés grabaciones sin sujeto.{' '}
          <a href="/grabaciones-sin-sujeto" className="font-semibold text-alphi-ink underline underline-offset-2">
            Ver grabaciones sin sujeto
          </a>
        </p>
      )
    }
    return (
      <p role="alert" className="rounded-lg border border-alphi-danger/30 bg-alphi-dangersoft px-3 py-2 text-sm text-alphi-danger">
        No se pudieron cargar las grabaciones sin sujeto. Recargá la página.
      </p>
    )
  }
  if (audios === null) return variant === 'inicio' ? null : <p className="text-sm text-alphi-inkmuted">Cargando…</p>
  if (audios.length === 0) {
    return variant === 'inicio' ? null : <p className="text-sm text-alphi-inkmuted">No tenés grabaciones sin sujeto.</p>
  }

  // Quien coordina puede estar viendo también las de otras personas: el texto no dice «que hiciste».
  const whose = audios.some((audio) => audio.own === false) ? 'que' : 'que hiciste y que'
  return (
    <section id="grabaciones-sin-sujeto" className="space-y-3 rounded-2xl border border-alphi-line bg-alphi-surface p-5">
      <div>
        {/* En su página el título ya está arriba. */}
        {variant === 'inicio' ? <h2 className="text-sm font-bold uppercase tracking-wide text-alphi-inkmuted">Grabaciones sin sujeto</h2> : null}
        {variant === 'inicio' ? (
          <p className="mt-1 text-sm text-alphi-ink">
            Son grabaciones {whose} se retiraron de un sujeto porque la evolución se registró ahí por error. Se borran el mismo día en que se
            iban a borrar.{' '}
            <a href="/grabaciones-sin-sujeto" className="font-semibold underline underline-offset-2">
              Qué son y qué hacer con ellas
            </a>
          </p>
        ) : (
          <>
            <p className="mt-1 text-sm text-alphi-ink">
              Son grabaciones {whose} se retiraron de un sujeto porque la evolución se registró ahí por error. Siguen siendo datos clínicos:
              están cifradas, cada escucha queda registrada y se borran el mismo día en que se iban a borrar. Alphi no las pasa a otro sujeto: la
              evolución se escribe o se dicta de nuevo en el sujeto que corresponde.
            </p>
            <p className="mt-1 text-xs text-alphi-inkmuted">Las ven y las escuchan quien las grabó y quien coordina el estudio.</p>
          </>
        )}
      </div>
      {truncated ? (
        <p role="status" className="rounded-sm border border-alphi-warning bg-alphi-warningsoft px-3 py-2 text-xs text-alphi-warning">
          Se muestran las {audios.length} que se retiraron más recientemente. Hay más: las anteriores no aparecen en esta lista.
        </p>
      ) : null}
      <ul className="space-y-2">
        {audios.map((audio) => (
          <UnassignedAudioRow key={audio.id} audio={audio} />
        ))}
      </ul>
    </section>
  )
}
