'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { CalendarPlus, ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { agendaItemKind, type AgendaItemKind, type AgendaItemStatus } from '@ichtys/db/enums'
import { KIND_LABELS, STATUS_LABELS, TITLE_SUGGESTIONS } from '../../lib/agenda/agenda-schema'
import { addDays, dayLabel, isDayKey, isTimeOfDay, shortDayLabel } from '../../lib/agenda/agenda-time'
import { VisitPicker } from './visit-picker'
import { agendaOverrideReason } from '@ichtys/db/enums'
import { assigneeLine, hasVisitDelegation, needsOverrideReason, OVERRIDE_REASON_TEXTS, type DelegationLite } from '../../lib/agenda/assignment'
import { agendaError, daySummary, subjectOptions, subjectPlaceholder, type AgendaCard, type SubjectLoad } from '../../lib/agenda/agenda-view'

interface StudyChoice {
  id: string
  label: string
}

interface Doctor {
  id: string
  name: string
}

interface Props {
  /** Personas de la organización que pueden atender un turno. Vacío: el turno se agenda sin médico. */
  doctors?: Doctor[]
  /** Delegaciones vigentes o futuras por estudio; deciden qué médicos aparecen primero y cuándo hay que dar un motivo. */
  delegations?: Record<string, DelegationLite[]>
  day: string
  today: string
  week: string[]
  counts: Record<string, number>
  cards: AgendaCard[]
  studies: StudyChoice[]
  /** Quien mira puede agendar y cambiar turnos. */
  canEdit: boolean
}

const focusRing = 'focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus'
const fieldClass = `min-h-11 w-full rounded-lg border border-alphi-line bg-alphi-surface px-3 text-sm text-alphi-ink disabled:bg-alphi-disabledbg disabled:text-alphi-disabled ${focusRing}`
const ghostButton = `b-btn b-btn-m b-btn-secondary ${focusRing}`
// Semáforo de la agenda en variante segura (tokens B): programado activo en
// índigo, ocurrido apagado, anulado neutro, ausente en rojo suave.
const STATUS_CLASS: Record<AgendaItemStatus, string> = {
  scheduled: 'bg-alphi-accenttint text-alphi-accent',
  done: 'bg-alphi-disabledbg text-alphi-disabled',
  cancelled: 'bg-alphi-band text-alphi-inkmuted',
  no_show: 'bg-alphi-dangersoft text-alphi-danger',
}

/** Agenda del sitio: la semana arriba, los turnos del día y el alta de un turno. */
export function AgendaBoard({ doctors = [], delegations = {}, day, today, week, counts, cards, studies, canEdit }: Props) {
  const router = useRouter()
  const formId = useId()
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [moving, setMoving] = useState<{ id: string; day: string; time: string } | null>(null)
  const [reassigning, setReassigning] = useState<{ id: string; doctorId: string; reason: string } | null>(null)

  const [open, setOpen] = useState(false)
  const [studyId, setStudyId] = useState(studies[0]?.id ?? '')
  const [subjects, setSubjects] = useState<Array<{ id: string; label: string }>>([])
  const [subjectId, setSubjectId] = useState('')
  const [subjectLoad, setSubjectLoad] = useState<SubjectLoad>('idle')
  const [subjectAttempt, setSubjectAttempt] = useState(0)
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState<AgendaItemKind>('visit')
  const [newDay, setNewDay] = useState(day)
  const [time, setTime] = useState('09:00')
  const [duration, setDuration] = useState(30)
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [visitRepeated, setVisitRepeated] = useState(false)
  const [doctorId, setDoctorId] = useState('')
  const [reason, setReason] = useState('')

  useEffect(() => setNewDay(day), [day])

  useEffect(() => {
    if (!open || !studyId) return
    const controller = new AbortController()
    setSubjects([])
    setSubjectId('')
    setSubjectLoad('loading')
    fetch(`/api/studies/${studyId}/subjects`, { signal: controller.signal })
      .then(async (response) => {
        const options = subjectOptions(response.ok, response.ok ? await response.json().catch(() => null) : null)
        if (options === null) {
          setSubjectLoad('failed')
          return
        }
        setSubjects(options)
        setSubjectLoad('ready')
      })
      .catch(() => {
        // Cambiar de estudio cancela el pedido anterior: eso no es una falla.
        if (!controller.signal.aborted) setSubjectLoad('failed')
      })
    return () => controller.abort()
  }, [open, studyId, subjectAttempt])

  async function patch(card: AgendaCard, body: Record<string, string | null>) {
    if (pending) return
    setPending(card.id)
    setError(null)
    try {
      const response = await fetch(`/api/studies/${card.studyId}/agenda/${card.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => null)
        setError(agendaError(response.status, typeof payload === 'object' && payload !== null ? (payload as { error?: unknown }).error : null))
        return
      }
      setMoving(null)
      setReassigning(null)
      router.refresh()
    } catch {
      setError('No se pudo guardar el cambio. Revisá la conexión y probá de nuevo.')
    } finally {
      setPending(null)
    }
  }

  const studyDelegations = delegations[studyId] ?? []
  const withDelegation = kind === 'visit' ? doctors.filter((doctor) => hasVisitDelegation(studyDelegations, doctor.id, newDay)) : doctors
  const withoutDelegation = kind === 'visit' ? doctors.filter((doctor) => !withDelegation.includes(doctor)) : []
  const mustGiveReason = needsOverrideReason(kind, studyDelegations, doctorId || null, newDay)
  const doctorName = (id: string | null) => (id === null ? null : (doctors.find((doctor) => doctor.id === id)?.name ?? 'Persona que ya no está'))

  const formProblem = mustGiveReason && !reason ? 'Elegí el motivo de asignar a alguien sin delegación.' : visitRepeated ? 'Esa visita ya se hizo: elegí la que sigue.' : !studyId ? 'Elegí el estudio.' : title.trim().length < 2 ? 'Escribí el nombre del turno.' : !isDayKey(newDay) ? 'Elegí el día.' : !isTimeOfDay(time) ? 'Elegí la hora.' : null

  async function create(event: FormEvent) {
    event.preventDefault()
    if (saving || formProblem) return
    setSaving(true)
    setFormError(null)
    try {
      const response = await fetch(`/api/studies/${studyId}/agenda`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ subjectId: subjectId || null, title: title.trim(), kind, day: newDay, time, durationMinutes: duration, notes: notes.trim() || null, assignedUserId: doctorId || null, overrideReason: mustGiveReason ? reason : null }),
      })
      if (response.status !== 201) {
        const payload: unknown = await response.json().catch(() => null)
        setFormError(agendaError(response.status, typeof payload === 'object' && payload !== null ? (payload as { error?: unknown }).error : null))
        return
      }
      setTitle('')
      setNotes('')
      setDoctorId('')
      setReason('')
      setOpen(false)
      if (newDay === day) router.refresh()
      else router.push(`/agenda?dia=${newDay}`)
    } catch {
      setFormError('No se pudo guardar el turno. Revisá la conexión y probá de nuevo.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <nav aria-label="Semana" className="flex flex-wrap items-center gap-2">
        <Link href={`/agenda?dia=${addDays(week[0]!, -7)}`} aria-label="Semana anterior" className={ghostButton}>
          <ChevronLeft aria-hidden="true" className="h-4 w-4" />
        </Link>
        <ol className="grid min-w-0 flex-1 grid-cols-7 gap-1.5">
          {week.map((key) => (
            <li key={key}>
              <Link
                href={`/agenda?dia=${key}`}
                aria-current={key === day ? 'date' : undefined}
                className={`flex min-h-14 flex-col items-center justify-center rounded-xl border px-1 text-center text-sm font-semibold ${focusRing} ${
                  key === day
                    ? 'border-alphi-accent bg-alphi-accent text-alphi-onaccent'
                    : key === today
                      ? 'border-alphi-accent bg-alphi-accenttint text-alphi-accent'
                      : 'border-alphi-line bg-alphi-surface text-alphi-ink hover:bg-alphi-accenttint'
                }`}
              >
                <span>{shortDayLabel(key)}</span>
                <span className={`text-xs font-normal ${key === day ? 'text-alphi-onaccent' : 'text-alphi-inkmuted'}`}>{counts[key] ? `${counts[key]} ${counts[key] === 1 ? 'turno' : 'turnos'}` : '—'}</span>
              </Link>
            </li>
          ))}
        </ol>
        <Link href={`/agenda?dia=${addDays(week[0]!, 7)}`} aria-label="Semana siguiente" className={ghostButton}>
          <ChevronRight aria-hidden="true" className="h-4 w-4" />
        </Link>
        {day !== today ? (
          <Link href="/agenda" className={ghostButton}>
            Hoy
          </Link>
        ) : null}
      </nav>

      <section aria-labelledby={`${formId}-dia`} className="b-card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id={`${formId}-dia`} className="text-b-h2 text-alphi-ink">
              {dayLabel(day).replace(/^./, (first) => first.toUpperCase())}
              {day === today ? <span className="ml-2 rounded-full bg-alphi-accenttint px-2.5 py-1 text-xs font-semibold text-alphi-accent">Hoy</span> : null}
            </h2>
            <p className="text-sm text-alphi-inkmuted">{daySummary(cards)}</p>
          </div>
          {canEdit && studies.length > 0 && !open ? (
            <button type="button" className={`b-btn b-btn-m b-btn-primary ${focusRing}`} onClick={() => setOpen(true)}>
              <CalendarPlus aria-hidden="true" className="h-4 w-4" />
              Agendar turno
            </button>
          ) : null}
        </div>

        {open ? (
          <form onSubmit={create} className="mb-4 flex flex-col gap-3 rounded-2xl border border-alphi-accent bg-alphi-accenttint p-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-sm font-semibold text-alphi-ink" htmlFor={`${formId}-study`}>
                Estudio
                <select id={`${formId}-study`} className={fieldClass} value={studyId} onChange={(event) => setStudyId(event.target.value)}>
                  {studies.map((study) => (
                    <option key={study.id} value={study.id}>
                      {study.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-semibold text-alphi-ink" htmlFor={`${formId}-subject`}>
                Sujeto
                <select id={`${formId}-subject`} className={fieldClass} value={subjectId} onChange={(event) => setSubjectId(event.target.value)}>
                  <option value="">{subjectPlaceholder(subjectLoad)}</option>
                  {subjects.map((subject) => (
                    <option key={subject.id} value={subject.id}>
                      {subject.label}
                    </option>
                  ))}
                </select>
                {subjectLoad === 'failed' ? (
                  <span role="alert" className="text-sm font-semibold text-alphi-danger">
                    No se pudo cargar la lista de sujetos de este estudio. Si el turno es de un sujeto, no lo guardes todavía.{' '}
                    <button type="button" className={`underline ${focusRing}`} onClick={() => setSubjectAttempt((attempt) => attempt + 1)}>
                      Reintentar
                    </button>
                  </span>
                ) : null}
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-semibold text-alphi-ink" htmlFor={`${formId}-title`}>
                Turno
                <input id={`${formId}-title`} className={fieldClass} value={title} maxLength={80} list={`${formId}-titles`} autoComplete="off" placeholder="Visita 3" onChange={(event) => setTitle(event.target.value)} />
                <datalist id={`${formId}-titles`}>
                  {TITLE_SUGGESTIONS.map((suggestion) => (
                    <option key={suggestion} value={suggestion} />
                  ))}
                </datalist>
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-semibold text-alphi-ink" htmlFor={`${formId}-kind`}>
                Tipo
                <select id={`${formId}-kind`} className={fieldClass} value={kind} onChange={(event) => setKind(event.target.value as AgendaItemKind)}>
                  {agendaItemKind.map((option) => (
                    <option key={option} value={option}>
                      {KIND_LABELS[option]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-semibold text-alphi-ink" htmlFor={`${formId}-day`}>
                Día
                <input id={`${formId}-day`} type="date" className={fieldClass} value={newDay} onChange={(event) => setNewDay(event.target.value)} />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1.5 text-sm font-semibold text-alphi-ink" htmlFor={`${formId}-time`}>
                  Hora
                  <input id={`${formId}-time`} type="time" className={fieldClass} value={time} onChange={(event) => setTime(event.target.value)} />
                </label>
                <label className="flex flex-col gap-1.5 text-sm font-semibold text-alphi-ink" htmlFor={`${formId}-duration`}>
                  Duración
                  <select id={`${formId}-duration`} className={fieldClass} value={duration} onChange={(event) => setDuration(Number(event.target.value))}>
                    {[15, 30, 45, 60, 90, 120, 180, 240].map((minutes) => (
                      <option key={minutes} value={minutes}>
                        {minutes < 60 ? `${minutes} min` : `${minutes / 60} h`}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
            {doctors.length > 0 ? (
              <div className="flex flex-col gap-3">
                <label className="flex flex-col gap-1.5 text-sm font-semibold text-alphi-ink" htmlFor={`${formId}-doctor`}>
                  Médico (opcional)
                  <select
                    id={`${formId}-doctor`}
                    className={fieldClass}
                    value={doctorId}
                    onChange={(event) => {
                      setDoctorId(event.target.value)
                      setReason('')
                    }}
                  >
                    <option value="">Sin asignar</option>
                    {withDelegation.length > 0 ? (
                      <optgroup label={kind === 'visit' ? 'Con delegación vigente para visitas' : 'Equipo'}>
                        {withDelegation.map((doctor) => (
                          <option key={doctor.id} value={doctor.id}>
                            {doctor.name}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                    {withoutDelegation.length > 0 ? (
                      <optgroup label="Sin delegación vigente">
                        {withoutDelegation.map((doctor) => (
                          <option key={doctor.id} value={doctor.id}>
                            {doctor.name}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </select>
                </label>
                {mustGiveReason ? (
                  <div role="alert" className="b-alert b-alert-warning flex flex-col gap-2 px-4 py-3 text-sm">
                    <p>Esta persona no tiene delegación vigente para visitas en este estudio el día elegido. Podés agendarla igual, pero tiene que quedar el motivo.</p>
                    <label className="flex flex-col gap-1.5 font-semibold text-alphi-ink" htmlFor={`${formId}-reason`}>
                      Motivo
                      <select id={`${formId}-reason`} className={fieldClass} value={reason} onChange={(event) => setReason(event.target.value)}>
                        <option value="">Elegí el motivo</option>
                        {agendaOverrideReason.map((option) => (
                          <option key={option} value={option}>
                            {OVERRIDE_REASON_TEXTS[option]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                ) : null}
              </div>
            ) : null}
            {kind === 'visit' && subjectId ? <VisitPicker studyId={studyId} subjectId={subjectId} title={title} onPick={setTitle} onRepeated={setVisitRepeated} /> : null}
            <label className="flex flex-col gap-1.5 text-sm font-semibold text-alphi-ink" htmlFor={`${formId}-notes`}>
              Notas (opcional)
              <textarea id={`${formId}-notes`} className={`${fieldClass} min-h-20 py-2`} value={notes} maxLength={500} onChange={(event) => setNotes(event.target.value)} />
              <span className="text-xs font-normal text-alphi-inkmuted">Se guardan cifradas. En el nombre del turno no pongas datos del paciente.</span>
            </label>
            {formError ? (
              <p role="alert" className="b-alert b-alert-danger px-4 py-3 text-sm">
                {formError}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center justify-end gap-2">
              {formProblem ? <p className="mr-auto text-sm text-alphi-inkmuted">{formProblem}</p> : null}
              <button type="button" className={`min-h-11 rounded-lg px-4 text-sm font-semibold text-alphi-inkmuted hover:text-alphi-ink ${focusRing}`} onClick={() => setOpen(false)}>
                Cancelar
              </button>
              <button type="submit" disabled={saving || formProblem !== null || subjectLoad === 'loading'} className={`b-btn b-btn-m b-btn-primary ${focusRing} disabled:opacity-50`}>
                {saving ? 'Guardando…' : 'Guardar turno'}
              </button>
            </div>
          </form>
        ) : null}

        {error ? (
          <p role="alert" className="b-alert b-alert-danger mb-3 px-4 py-3 text-sm">
            {error}
          </p>
        ) : null}

        {cards.length === 0 ? (
          <p className="rounded-xl bg-alphi-band px-4 py-6 text-center text-sm text-alphi-inkmuted">
            No hay turnos para este día.{canEdit && studies.length === 0 ? ' Para agendar hace falta un estudio activo.' : ''}
          </p>
        ) : (
          <ol className="flex flex-col gap-2">
            {cards.map((card) => (
              <li key={card.id} className={`rounded-xl border border-alphi-line p-3 ${card.status === 'cancelled' ? 'bg-alphi-band opacity-80' : 'bg-alphi-surface'}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <p className="w-14 shrink-0 text-lg font-bold tabular-nums text-alphi-ink">{card.time}</p>
                    <div className="min-w-0">
                      <p className={`font-semibold text-alphi-ink ${card.status === 'cancelled' ? 'line-through' : ''}`}>{card.title}</p>
                      <p className="text-sm text-alphi-inkmuted">
                        {[card.subjectCode, card.studyLabel, KIND_LABELS[card.kind], card.durationMinutes < 60 ? `${card.durationMinutes} min` : `${card.durationMinutes / 60} h`].filter(Boolean).join(' · ')}
                      </p>
                      {assigneeLine(doctorName(card.assignedUserId), card.assignedOverrideReason) ? <p className="text-sm text-alphi-inkmuted">{assigneeLine(doctorName(card.assignedUserId), card.assignedOverrideReason)}</p> : null}
                      {card.notes ? <p className="mt-1 whitespace-pre-wrap text-sm text-alphi-ink">{card.notes}</p> : null}
                    </div>
                  </div>
                  <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_CLASS[card.status]}`}>{STATUS_LABELS[card.status]}</span>
                </div>

                {canEdit ? (
                  moving?.id === card.id ? (
                    <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-alphi-linesoft pt-3">
                      <label className="flex flex-col gap-1 text-xs font-semibold text-alphi-inkmuted">
                        Nuevo día
                        <input type="date" className={fieldClass} value={moving.day} onChange={(event) => setMoving({ ...moving, day: event.target.value })} />
                      </label>
                      <label className="flex flex-col gap-1 text-xs font-semibold text-alphi-inkmuted">
                        Nueva hora
                        <input type="time" className={fieldClass} value={moving.time} onChange={(event) => setMoving({ ...moving, time: event.target.value })} />
                      </label>
                      <button type="button" disabled={pending !== null || !isDayKey(moving.day) || !isTimeOfDay(moving.time)} className={ghostButton} onClick={() => void patch(card, { day: moving.day, time: moving.time })}>
                        Guardar
                      </button>
                      <button type="button" className={`min-h-11 rounded-lg px-3 text-sm font-semibold text-alphi-inkmuted hover:text-alphi-ink ${focusRing}`} onClick={() => setMoving(null)}>
                        Cancelar
                      </button>
                    </div>
                  ) : reassigning?.id === card.id ? (
                    (() => {
                      const cardDelegations = delegations[card.studyId] ?? []
                      const cardWithDelegation = card.kind === 'visit' ? doctors.filter((doctor) => hasVisitDelegation(cardDelegations, doctor.id, card.day)) : doctors
                      const cardWithoutDelegation = card.kind === 'visit' ? doctors.filter((doctor) => !cardWithDelegation.includes(doctor)) : []
                      const cardMustGiveReason = needsOverrideReason(card.kind, cardDelegations, reassigning.doctorId || null, card.day)
                      const cardReassignProblem = cardMustGiveReason && !reassigning.reason ? 'Elegí el motivo de asignar a alguien sin delegación.' : null
                      return (
                        <div className="mt-3 flex flex-col gap-3 border-t border-alphi-linesoft pt-3">
                          <label className="flex flex-col gap-1.5 text-sm font-semibold text-alphi-ink">
                            Cambiar médico
                            <select
                              className={fieldClass}
                              value={reassigning.doctorId}
                              onChange={(event) => setReassigning({ ...reassigning, doctorId: event.target.value, reason: '' })}
                            >
                              <option value="">Sin asignar</option>
                              {cardWithDelegation.length > 0 ? (
                                <optgroup label={card.kind === 'visit' ? 'Con delegación vigente para visitas' : 'Equipo'}>
                                  {cardWithDelegation.map((doctor) => (
                                    <option key={doctor.id} value={doctor.id}>
                                      {doctor.name}
                                    </option>
                                  ))}
                                </optgroup>
                              ) : null}
                              {cardWithoutDelegation.length > 0 ? (
                                <optgroup label="Sin delegación vigente">
                                  {cardWithoutDelegation.map((doctor) => (
                                    <option key={doctor.id} value={doctor.id}>
                                      {doctor.name}
                                    </option>
                                  ))}
                                </optgroup>
                              ) : null}
                            </select>
                          </label>
                          {cardMustGiveReason ? (
                            <div role="alert" className="b-alert b-alert-warning flex flex-col gap-2 px-4 py-3 text-sm">
                              <p>Esta persona no tiene delegación vigente para visitas en este estudio el día del turno. Podés asignarla igual, pero tiene que quedar el motivo.</p>
                              <label className="flex flex-col gap-1.5 font-semibold text-alphi-ink">
                                Motivo
                                <select className={fieldClass} value={reassigning.reason} onChange={(event) => setReassigning({ ...reassigning, reason: event.target.value })}>
                                  <option value="">Elegí el motivo</option>
                                  {agendaOverrideReason.map((option) => (
                                    <option key={option} value={option}>
                                      {OVERRIDE_REASON_TEXTS[option]}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            </div>
                          ) : null}
                          <div className="flex flex-wrap items-center gap-2">
                            {cardReassignProblem ? <p className="mr-auto text-sm text-alphi-inkmuted">{cardReassignProblem}</p> : null}
                            <button
                              type="button"
                              disabled={pending !== null || cardReassignProblem !== null}
                              className={ghostButton}
                              onClick={() =>
                                void patch(card, {
                                  assignedUserId: reassigning.doctorId || null,
                                  overrideReason: cardMustGiveReason ? reassigning.reason : null,
                                })
                              }
                            >
                              Guardar
                            </button>
                            <button type="button" className={`min-h-11 rounded-lg px-3 text-sm font-semibold text-alphi-inkmuted hover:text-alphi-ink ${focusRing}`} onClick={() => setReassigning(null)}>
                              Cancelar
                            </button>
                          </div>
                        </div>
                      )
                    })()
                  ) : (
                    <div className="mt-3 flex flex-wrap gap-2 border-t border-alphi-linesoft pt-3">
                      {card.status === 'scheduled' ? (
                        <>
                          <button type="button" disabled={pending !== null} className={ghostButton} onClick={() => void patch(card, { status: 'done' })}>
                            Marcar hecho
                          </button>
                          <button type="button" disabled={pending !== null} className={ghostButton} onClick={() => void patch(card, { status: 'no_show' })}>
                            No vino
                          </button>
                          <button type="button" disabled={pending !== null} className={ghostButton} onClick={() => setMoving({ id: card.id, day: card.day, time: card.time })}>
                            Reprogramar
                          </button>
                          {doctors.length > 0 ? (
                            <button
                              type="button"
                              disabled={pending !== null}
                              className={ghostButton}
                              onClick={() => setReassigning({ id: card.id, doctorId: card.assignedUserId ?? '', reason: card.assignedOverrideReason ?? '' })}
                            >
                              Cambiar médico
                            </button>
                          ) : null}
                          <button type="button" disabled={pending !== null} className={`min-h-11 rounded-lg px-3 text-sm font-semibold text-alphi-danger hover:bg-alphi-dangersoft disabled:opacity-50 ${focusRing}`} onClick={() => void patch(card, { status: 'cancelled' })}>
                            Cancelar turno
                          </button>
                        </>
                      ) : (
                        <>
                          <button type="button" disabled={pending !== null} className={ghostButton} onClick={() => void patch(card, { status: 'scheduled' })}>
                            Volver a programado
                          </button>
                          {card.status !== 'done' ? (
                            <button type="button" disabled={pending !== null} className={ghostButton} onClick={() => setMoving({ id: card.id, day: card.day, time: card.time })}>
                              Reprogramar
                            </button>
                          ) : null}
                          {doctors.length > 0 ? (
                            <button
                              type="button"
                              disabled={pending !== null}
                              className={ghostButton}
                              onClick={() => setReassigning({ id: card.id, doctorId: card.assignedUserId ?? '', reason: card.assignedOverrideReason ?? '' })}
                            >
                              Cambiar médico
                            </button>
                          ) : null}
                        </>
                      )}
                    </div>
                  )
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  )
}
