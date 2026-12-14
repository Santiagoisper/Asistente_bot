'use client'

import { useCallback, useState } from 'react'
import type { DelegationRole, DelegationTask } from '@ichtys/db'
import {
  DELEGATION_ERROR_TEXTS,
  ORIGIN_TEXTS,
  ROLE_TEXTS,
  STATUS_TEXTS,
  TASK_TEXTS,
  formatDayKey,
  type DelegationErrorCode,
  type DelegationStatus,
} from '../../lib/access/delegation-ui'
import { rateLimitedText } from '../../lib/security/rate-limit-message'

/**
 * Delegaciones del equipo por estudio (docs/decisions/delegacion-equipo-estudio.md). Un desplegable por estudio: se
 * abre y recién ahí pide sus delegaciones. No autoriza ni bloquea nada: deja constancia de quién tiene delegado qué.
 * Los textos salen de lib/access/delegation-schema.ts (L6).
 */

interface DelegationRow {
  id: string
  userId: string
  studyRole: DelegationRole
  tasks: DelegationTask[]
  validFrom: string
  validUntil: string | null
  origin: keyof typeof ORIGIN_TEXTS
  status: DelegationStatus
}

interface PersonRef {
  userId: string
  name: string
}

async function errorText(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string }
    const limited = rateLimitedText(body)
    if (limited) return limited
    if (body.error && body.error in DELEGATION_ERROR_TEXTS) return DELEGATION_ERROR_TEXTS[body.error as DelegationErrorCode]
  } catch {
    // sin cuerpo JSON: cae al genérico
  }
  return 'No se pudo guardar; probá de nuevo.'
}

const ROLE_KEYS = Object.keys(ROLE_TEXTS) as DelegationRole[]
const TASK_KEYS = Object.keys(TASK_TEXTS) as DelegationTask[]

const FIELD =
  'rounded-lg border border-alphi-line bg-alphi-surface px-2 py-1 text-xs text-alphi-ink focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus'

export function DelegationsPanel({ studies, people }: { studies: { id: string; name: string }[]; people: PersonRef[] }) {
  if (studies.length === 0) return null
  return (
    <section className="b-card space-y-3 p-4" aria-labelledby="delegations-title">
      <div>
        <h2 id="delegations-title" className="text-sm font-semibold text-alphi-ink">
          Delegaciones del equipo
        </h2>
        <p className="mt-1 text-xs text-alphi-inkmuted">
          Quién tiene delegada cada tarea en un estudio. Sirve para orientar la agenda y dejar constancia; no da ni quita
          permisos en Alphi. La carga una persona que administra accesos, nunca el propio delegado.
        </p>
      </div>
      <div className="space-y-2">
        {studies.map((study) => (
          <StudyDelegations key={study.id} study={study} people={people} />
        ))}
      </div>
    </section>
  )
}

function StudyDelegations({ study, people }: { study: { id: string; name: string }; people: PersonRef[] }) {
  const [rows, setRows] = useState<DelegationRow[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [userId, setUserId] = useState('')
  const [studyRole, setStudyRole] = useState<DelegationRole | ''>('')
  const [tasks, setTasks] = useState<DelegationTask[]>([])
  const [validFrom, setValidFrom] = useState('')
  const [validUntil, setValidUntil] = useState('')

  const base = `/api/studies/${study.id}/delegations`
  const nameOf = (id: string): string => people.find((p) => p.userId === id)?.name ?? 'Persona que ya no está'

  const load = useCallback(async (): Promise<void> => {
    try {
      const res = await fetch(base)
      if (!res.ok) throw new Error('load failed')
      setRows(((await res.json()) as { delegations: DelegationRow[] }).delegations)
      setLoadFailed(false)
    } catch {
      setLoadFailed(true)
    }
  }, [base])

  async function send(url: string, init: RequestInit, ok: string): Promise<boolean> {
    setBusy(true)
    setNotice(null)
    try {
      const res = await fetch(url, init)
      if (!res.ok) {
        setNotice({ text: await errorText(res), error: true })
        return false
      }
      setNotice({ text: ok, error: false })
      await load()
      return true
    } catch {
      setNotice({ text: 'No se pudo guardar; probá de nuevo.', error: true })
      return false
    } finally {
      setBusy(false)
    }
  }

  async function grant(): Promise<void> {
    if (userId === '' || studyRole === '' || tasks.length === 0 || validFrom === '') return
    const saved = await send(
      base,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userId, studyRole, tasks, validFrom, validUntil: validUntil || null, origin: 'alphi' }),
      },
      'Delegación cargada.',
    )
    if (saved) {
      setUserId('')
      setStudyRole('')
      setTasks([])
      setValidFrom('')
      setValidUntil('')
    }
  }

  const toggleTask = (task: DelegationTask): void =>
    setTasks((current) => (current.includes(task) ? current.filter((t) => t !== task) : [...current, task]))

  const canSave = !busy && userId !== '' && studyRole !== '' && tasks.length > 0 && validFrom !== ''

  return (
    <details
      className="rounded-lg border border-alphi-linesoft"
      onToggle={(event) => {
        if ((event.currentTarget as HTMLDetailsElement).open && rows === null) void load()
      }}
    >
      <summary className="cursor-pointer px-3 py-2 text-sm text-alphi-ink">
        {study.name}
        {rows !== null ? (
          <span className="text-xs text-alphi-inkmuted">
            {' '}
            · {rows.length} {rows.length === 1 ? 'delegación' : 'delegaciones'}
          </span>
        ) : null}
      </summary>

      <div className="space-y-3 border-t border-alphi-linesoft px-3 py-3">
        {loadFailed ? (
          <p className="b-alert b-alert-danger px-3 py-2 text-xs" role="alert">
            No se pudieron cargar las delegaciones. Cerrá y abrí el estudio para reintentar.
          </p>
        ) : rows === null ? (
          <p className="text-xs text-alphi-inkmuted">Cargando…</p>
        ) : rows.length === 0 ? (
          <p className="text-xs text-alphi-inkmuted">Todavía no hay delegaciones cargadas en este estudio.</p>
        ) : (
          <ul className="space-y-2">
            {rows.map((row) => (
              <li key={row.id} className="flex flex-wrap items-start justify-between gap-2 text-xs">
                <div>
                  <p className="font-semibold text-alphi-ink">
                    {nameOf(row.userId)} <span className="font-normal text-alphi-inkmuted">· {ROLE_TEXTS[row.studyRole]}</span>
                  </p>
                  <p className="text-alphi-inkmuted">{row.tasks.map((task) => TASK_TEXTS[task]).join(', ')}</p>
                  <p className="text-alphi-inkmuted">
                    Desde {formatDayKey(row.validFrom)}
                    {row.validUntil ? ` hasta ${formatDayKey(row.validUntil)}` : ' sin fecha de fin'} · {ORIGIN_TEXTS[row.origin]} ·{' '}
                    <span className={row.status === 'current' ? 'text-alphi-accent' : 'text-alphi-warning'}>{STATUS_TEXTS[row.status]}</span>
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Dar de baja la delegación de ${nameOf(row.userId)}`}
                  onClick={() => void send(`${base}/${row.id}`, { method: 'DELETE' }, 'Delegación dada de baja.')}
                  className="rounded-sm px-2 py-0.5 text-alphi-inkmuted hover:text-alphi-danger"
                >
                  Dar de baja
                </button>
              </li>
            ))}
          </ul>
        )}

        {notice ? (
          <p role={notice.error ? 'alert' : 'status'} className={notice.error ? 'b-alert b-alert-danger px-3 py-2 text-xs' : 'text-xs text-alphi-accent'}>
            {notice.text}
          </p>
        ) : null}

        <div className="space-y-2 border-t border-alphi-linesoft pt-3">
          <p className="text-xs font-semibold text-alphi-ink">Agregar una delegación</p>
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label={`Persona para ${study.name}`} value={userId} onChange={(e) => setUserId(e.target.value)} className={FIELD}>
              <option value="">Elegir persona…</option>
              {people.map((person) => (
                <option key={person.userId} value={person.userId}>
                  {person.name}
                </option>
              ))}
            </select>
            <select
              aria-label={`Rol en ${study.name}`}
              value={studyRole}
              onChange={(e) => setStudyRole(e.target.value as DelegationRole | '')}
              className={FIELD}
            >
              <option value="">Elegir rol…</option>
              {ROLE_KEYS.map((role) => (
                <option key={role} value={role}>
                  {ROLE_TEXTS[role]}
                </option>
              ))}
            </select>
          </div>
          <fieldset className="flex flex-wrap gap-3">
            <legend className="sr-only">Tareas delegadas</legend>
            {TASK_KEYS.map((task) => (
              <label key={task} className="flex items-center gap-1 text-xs text-alphi-ink">
                <input type="checkbox" checked={tasks.includes(task)} onChange={() => toggleTask(task)} />
                {TASK_TEXTS[task]}
              </label>
            ))}
          </fieldset>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1 text-xs text-alphi-inkmuted">
              Desde
              <input type="date" aria-label={`Desde para ${study.name}`} value={validFrom} onChange={(e) => setValidFrom(e.target.value)} className={FIELD} />
            </label>
            <label className="flex items-center gap-1 text-xs text-alphi-inkmuted">
              Hasta (opcional)
              <input
                type="date"
                aria-label={`Hasta para ${study.name}`}
                value={validUntil}
                min={validFrom || undefined}
                onChange={(e) => setValidUntil(e.target.value)}
                className={FIELD}
              />
            </label>
            <button type="button" disabled={!canSave} onClick={() => void grant()} className="b-btn b-btn-primary px-3 py-1 text-xs">
              Cargar delegación
            </button>
          </div>
        </div>
      </div>
    </details>
  )
}
