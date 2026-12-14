'use client'

import { useCallback, useEffect, useState } from 'react'
import type { MemberFunction } from '@ichtys/db'
import { AccessHistoryPanel } from './access-history-panel'
import { DelegationsPanel } from './delegations-panel'
import { ModePanel } from './mode-panel'
import { MONITOR_MEMBERSHIP_MAX_DAYS } from '../../lib/access/permissions'
import {
  ACCESS_EXPIRY_GUIDE,
  API_ERROR_TEXTS,
  FUNCTION_HINTS,
  FUNCTION_LABELS,
  MODE_TEXTS,
  ROLE_LABELS,
} from '../../lib/access/team-ui'
import { rateLimitedText } from '../../lib/security/rate-limit-message'

/**
 * Pantalla «Equipo y accesos» (docs/decisions/study-membership.md, paso 5).
 * Todo sale de la API (/api/org/team y sus dos subrutas); acá no hay lógica de
 * acceso propia. Cada flujo es un cuadro con su único botón (L5), y los textos
 * que la persona lee vienen de lib/access/team-ui.ts (L6).
 */

const DAY = 24 * 60 * 60 * 1000

export interface TeamPayload {
  mode: 'open' | 'enforced'
  openUntil: string | null
  truncated: boolean
  people: {
    userId: string
    name: string
    identifier: string
    role: string
    functions: MemberFunction[]
    suggestedFunctions: MemberFunction[]
    studies: { studyId: string; studyLabel: string | null; expiresAt: string | null }[]
    authorsWithoutInvestigator: boolean
    isSelf: boolean
  }[]
  studies: { id: string; name: string }[]
  orphanUserIds: string[]
}

type Action =
  | { kind: 'grant-function'; userId: string; functionKey: MemberFunction }
  | { kind: 'revoke-function'; userId: string; functionKey: MemberFunction }
  | { kind: 'grant-membership'; userId: string; studyId: string; studyLabel: string | null; expiresAt: string | null }
  | { kind: 'revoke-membership'; userId: string; studyId: string }

const ACTION_OK: Record<Action['kind'], string> = {
  'grant-function': 'Función asignada.',
  'revoke-function': 'Función quitada.',
  'grant-membership': 'Acceso dado.',
  'revoke-membership': 'Acceso quitado.',
}

function actionRequest(action: Action): { url: string; method: string; body: Record<string, unknown> } {
  switch (action.kind) {
    case 'grant-function':
      return { url: '/api/org/team/functions', method: 'POST', body: { userId: action.userId, functionKey: action.functionKey } }
    case 'revoke-function':
      return { url: '/api/org/team/functions', method: 'DELETE', body: { userId: action.userId, functionKey: action.functionKey } }
    case 'grant-membership':
      return {
        url: '/api/org/team/memberships',
        method: 'POST',
        body: {
          userId: action.userId,
          studyId: action.studyId,
          ...(action.studyLabel ? { studyLabel: action.studyLabel } : {}),
          ...(action.expiresAt ? { expiresAt: action.expiresAt } : {}),
        },
      }
    case 'revoke-membership':
      return { url: '/api/org/team/memberships', method: 'DELETE', body: { userId: action.userId, studyId: action.studyId } }
  }
}

/** Traduce un rechazo de la API al texto de team-ui; nunca muestra internals. */
async function errorText(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string }
    const limited = rateLimitedText(body)
    if (limited) return limited
    const { error } = body
    if (error && error in API_ERROR_TEXTS) return API_ERROR_TEXTS[error as keyof typeof API_ERROR_TEXTS]
  } catch {
    // sin cuerpo JSON: cae al genérico
  }
  return 'No se pudo guardar; probá de nuevo.'
}

const isoDate = (daysFromNow: number): string => new Date(Date.now() + daysFromNow * DAY).toISOString().slice(0, 10)

export function TeamAccessScreen({ timeZone }: { timeZone: string }) {
  const [data, setData] = useState<TeamPayload | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [noticeIsError, setNoticeIsError] = useState(false)
  const [pendingAction, setPendingAction] = useState<Action | null>(null)
  // Cambia cada vez que el equipo se vuelve a leer: el historial vuelve a su primera página.
  const [historyKey, setHistoryKey] = useState(0)

  const load = useCallback(async (): Promise<void> => {
    const res = await fetch('/api/org/team')
    if (!res.ok) throw new Error('load failed')
    setData((await res.json()) as TeamPayload)
    setHistoryKey((key) => key + 1)
  }, [])

  useEffect(() => {
    void (async () => {
      try {
        await load()
      } catch {
        setLoadFailed(true)
      }
    })()
  }, [load])

  async function run(action: Action): Promise<void> {
    setPendingAction(action)
    setNotice(null)
    try {
      const { url, method, body } = actionRequest(action)
      const res = await fetch(url, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        setNotice(await errorText(res))
        setNoticeIsError(true)
        return
      }
      setNotice(ACTION_OK[action.kind])
      setNoticeIsError(false)
      await load() // el estado que se ve vuelve a ser el del servidor
    } catch {
      setNotice('No se pudo guardar; probá de nuevo.')
      setNoticeIsError(true)
    } finally {
      setPendingAction(null)
    }
  }

  if (loadFailed) {
    return (
      <section className="mx-auto max-w-5xl space-y-4">
        <h1 className="text-b-h1 text-alphi-ink">Equipo y accesos</h1>
        <p className="b-alert b-alert-danger px-4 py-3 text-sm" role="alert">
          No se pudo cargar el equipo. Recargá la página.
        </p>
      </section>
    )
  }

  if (!data) {
    return (
      <section className="mx-auto max-w-5xl space-y-4">
        <h1 className="text-b-h1 text-alphi-ink">Equipo y accesos</h1>
        <p className="text-sm text-alphi-inkmuted">Cargando…</p>
      </section>
    )
  }

  const mode = MODE_TEXTS[data.mode]

  return (
    <section className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-b-h1 text-alphi-ink">Equipo y accesos</h1>
        <p className="mt-1 text-b-help text-alphi-inkmuted">Quién tiene cada función y a qué estudios entra.</p>
      </div>

      <div className="b-card p-4">
        <p className="text-sm font-semibold text-alphi-ink">{mode.title}</p>
        <p className="mt-1 text-sm text-alphi-inkmuted">{mode.detail}</p>
      </div>

      <ModePanel onChanged={load} />

      {data.truncated ? (
        <p className="b-alert b-alert-warning px-4 py-3 text-sm" role="status">
          La lista viene incompleta porque la organización tiene mucha gente. Para dar funciones o accesos, usá el
          identificador exacto de cada persona.
        </p>
      ) : null}

      {data.orphanUserIds.length > 0 ? (
        <div className="b-card p-4">
          <p className="text-sm font-semibold text-alphi-ink">Accesos de personas que ya no están</p>
          <p className="mt-1 text-sm text-alphi-inkmuted">
            Quedan funciones o accesos de {data.orphanUserIds.length}{' '}
            {data.orphanUserIds.length === 1 ? 'persona que dejó' : 'personas que dejaron'} la organización. Figuran
            abajo para poder darlas de baja.
          </p>
        </div>
      ) : null}

      {notice ? (
        <p
          role="status"
          className={
            noticeIsError
              ? 'b-alert b-alert-danger px-4 py-3 text-sm'
              : 'rounded-lg border border-alphi-line bg-alphi-accenttint px-4 py-3 text-sm text-alphi-accent'
          }
        >
          {notice}
        </p>
      ) : null}

      <div className="space-y-4">
        {data.people.map((person) => (
          <MemberRow
            key={person.userId}
            person={person}
            studies={data.studies}
            pending={pendingAction}
            onAction={(action) => void run(action)}
          />
        ))}
        {data.people.length === 0 ? (
          <p className="text-sm text-alphi-inkmuted">No hay integrantes en la organización.</p>
        ) : null}
      </div>

      <DelegationsPanel studies={data.studies} people={data.people.map((person) => ({ userId: person.userId, name: person.name }))} />

      <AccessHistoryPanel people={data.people} studies={data.studies} refreshKey={historyKey} timeZone={timeZone} listTruncated={data.truncated} />
    </section>
  )
}

function MemberRow({
  person,
  studies,
  pending,
  onAction,
}: {
  person: TeamPayload['people'][number]
  studies: TeamPayload['studies']
  pending: Action | null
  onAction: (action: Action) => void
}) {
  // Un cuadro por flujo (L5): funciones acá, accesos a estudios más abajo.
  const [selectedFunction, setSelectedFunction] = useState<MemberFunction | ''>('')
  const [selectedStudy, setSelectedStudy] = useState<string>('')
  const [studyLabel, setStudyLabel] = useState('')
  const [expiresOn, setExpiresOn] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)

  const studyName = (studyId: string): string => studies.find((s) => s.id === studyId)?.name ?? studyId
  const assignableFunctions = (Object.keys(FUNCTION_LABELS) as MemberFunction[]).filter(
    (fn) => !person.functions.includes(fn),
  )
  const monitorNeedsExpiry = person.functions.includes('monitor')
  const isBusy = pending !== null && 'userId' in pending && pending.userId === person.userId

  function grantMembership(): void {
    setLocalError(null)
    // La validación del servidor (M4/M18/M19), anticipada acá para no hacer
    // viajar un cuerpo que ya sabemos rechazado. El servidor sigue mandando.
    if (monitorNeedsExpiry && !expiresOn) {
      setLocalError(API_ERROR_TEXTS.monitor_requires_expiry)
      return
    }
    if (expiresOn && new Date(`${expiresOn}T00:00:00Z`).getTime() - Date.now() > MONITOR_MEMBERSHIP_MAX_DAYS * DAY) {
      setLocalError(API_ERROR_TEXTS.monitor_expiry_too_far)
      return
    }
    onAction({
      kind: 'grant-membership',
      userId: person.userId,
      studyId: selectedStudy,
      studyLabel: studyLabel.trim() || null,
      expiresAt: expiresOn ? new Date(`${expiresOn}T00:00:00Z`).toISOString() : null,
    })
  }

  return (
    <article className="b-card divide-y divide-alphi-linesoft">
      <header className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3">
        <div>
          <p className="text-sm font-semibold text-alphi-ink">
            {person.name}
            {person.isSelf ? <span className="ml-2 text-xs font-normal text-alphi-inkmuted">(vos)</span> : null}
          </p>
          <p className="text-xs text-alphi-inkmuted">
            {person.identifier} · rol: {ROLE_LABELS[person.role as keyof typeof ROLE_LABELS] ?? person.role}
          </p>
        </div>
        {person.authorsWithoutInvestigator ? (
          <p className="text-xs text-alphi-warning">Escribió evoluciones y no tiene la función Investigador/a (M15)</p>
        ) : null}
      </header>

      <div className="space-y-3 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {person.functions.map((fn) => (
            <span
              key={fn}
              title={FUNCTION_HINTS[fn]}
              className="inline-flex items-center gap-1 rounded-full border border-alphi-accent/40 bg-alphi-accenttint px-2.5 py-0.5 text-xs text-alphi-accent"
            >
              {FUNCTION_LABELS[fn]}
              <button
                type="button"
                aria-label={`Quitar ${FUNCTION_LABELS[fn]}`}
                disabled={isBusy}
                onClick={() => onAction({ kind: 'revoke-function', userId: person.userId, functionKey: fn })}
                className="rounded-sm px-1 text-alphi-inkmuted hover:text-alphi-accent"
              >
                ×
              </button>
            </span>
          ))}
          {person.functions.length === 0 ? <span className="text-xs text-alphi-inkmuted">Sin funciones cargadas.</span> : null}
        </div>

        {person.suggestedFunctions.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-alphi-inkmuted">Sugerido por su rol:</span>
            {person.suggestedFunctions.map((fn) => (
              <button
                key={fn}
                type="button"
                title={FUNCTION_HINTS[fn]}
                disabled={isBusy}
                onClick={() => onAction({ kind: 'grant-function', userId: person.userId, functionKey: fn })}
                className="rounded-full border border-dashed border-alphi-linesoft bg-alphi-surface px-2.5 py-0.5 text-xs text-alphi-inkmuted hover:border-alphi-accent hover:text-alphi-accent"
              >
                + {FUNCTION_LABELS[fn]}
              </button>
            ))}
          </div>
        ) : null}

        {assignableFunctions.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={`Función para ${person.name}`}
              value={selectedFunction}
              onChange={(e) => setSelectedFunction(e.target.value as MemberFunction | '')}
              className="rounded-lg border border-alphi-line bg-alphi-surface px-2 py-1 text-xs text-alphi-ink focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus"
            >
              <option value="">Elegir función…</option>
              {assignableFunctions.map((fn) => (
                <option key={fn} value={fn} title={FUNCTION_HINTS[fn]}>
                  {FUNCTION_LABELS[fn]}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={isBusy || selectedFunction === ''}
              onClick={() => {
                if (selectedFunction === '') return // estrecha el estado para el cuerpo del pedido
                onAction({ kind: 'grant-function', userId: person.userId, functionKey: selectedFunction })
                setSelectedFunction('')
              }}
              className="b-btn b-btn-secondary px-3 py-1 text-xs"
            >
              Asignar
            </button>
          </div>
        ) : (
          <p className="text-xs text-alphi-inkmuted">Tiene todas las funciones.</p>
        )}
      </div>

      <div className="space-y-3 px-4 py-3">
        <ul className="space-y-1">
          {person.studies.map((membership) => {
            const expired = membership.expiresAt !== null && new Date(membership.expiresAt).getTime() <= Date.now()
            return (
              <li key={membership.studyId} className="flex items-center justify-between gap-2 text-xs">
                <span className="text-alphi-ink">
                  {studyName(membership.studyId)}
                  {membership.studyLabel ? <span className="text-alphi-inkmuted"> · {membership.studyLabel}</span> : null}
                  {membership.expiresAt ? (
                    <span className={expired ? 'text-alphi-danger' : 'text-alphi-inkmuted'}>
                      {' '}
                      · vence {new Date(membership.expiresAt).toLocaleDateString('es-AR')}
                      {expired ? ' (vencido)' : ''}
                    </span>
                  ) : null}
                </span>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onAction({ kind: 'revoke-membership', userId: person.userId, studyId: membership.studyId })}
                  className="rounded-sm px-2 py-0.5 text-alphi-inkmuted hover:text-alphi-danger"
                >
                  Quitar acceso
                </button>
              </li>
            )
          })}
          {person.studies.length === 0 ? (
            <li className="text-xs text-alphi-inkmuted">Sin acceso a estudios.</li>
          ) : null}
        </ul>

        {studies.length > 0 ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label={`Estudio para ${person.name}`}
                value={selectedStudy}
                onChange={(e) => setSelectedStudy(e.target.value)}
                className="rounded-lg border border-alphi-line bg-alphi-surface px-2 py-1 text-xs text-alphi-ink focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus"
              >
                <option value="">Elegir estudio…</option>
                {studies.map((study) => (
                  <option key={study.id} value={study.id}>
                    {study.name}
                  </option>
                ))}
              </select>
              <input
                aria-label={`Etiqueta en el estudio para ${person.name}`}
                value={studyLabel}
                onChange={(e) => setStudyLabel(e.target.value)}
                maxLength={60}
                placeholder="Etiqueta (PI, Sub-PI…)"
                className="w-40 rounded-lg border border-alphi-line bg-alphi-surface px-2 py-1 text-xs text-alphi-ink focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus"
              />
              <input
                type="date"
                aria-label={`Vencimiento para ${person.name}`}
                value={expiresOn}
                onChange={(e) => setExpiresOn(e.target.value)}
                min={isoDate(1)}
                max={isoDate(MONITOR_MEMBERSHIP_MAX_DAYS)}
                required={monitorNeedsExpiry || undefined}
                className="rounded-lg border border-alphi-line bg-alphi-surface px-2 py-1 text-xs text-alphi-ink focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus"
              />
              <button
                type="button"
                disabled={isBusy || selectedStudy === ''}
                onClick={grantMembership}
                className="b-btn b-btn-primary px-3 py-1 text-xs"
              >
                Dar acceso
              </button>
            </div>
            <p className="text-xs text-alphi-inkmuted">{ACCESS_EXPIRY_GUIDE}</p>
            {localError ? <p className="text-xs text-alphi-danger" role="alert">{localError}</p> : null}
          </div>
        ) : null}
      </div>
    </article>
  )
}
