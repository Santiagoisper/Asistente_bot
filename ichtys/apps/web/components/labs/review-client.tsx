'use client'

import Link from 'next/link'
import { NO_DESTINATION, describeDelivery } from '@ichtys/integrations/connector'
import { Copy, Download, ExternalLink, Plus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { copyText } from '../../lib/labs/copy-text'
import { downloadName } from '../../lib/labs/lab-export'
import type { LabReportContent } from '../../lib/labs/lab-report-content'
import {
  decideValue,
  emptyManualRow,
  newFieldNote,
  formatReading,
  readingChoices,
  rowProblem,
  toConfirmPayload,
  toReviewRow,
  withPrintedValue,
  type ReviewRow,
  type ReviewPhase,
} from '../../lib/labs/review-rows'
import { initialSampleDateField, sampleDateDecision, sampleDateHelp, sampleDateMax } from '../../lib/labs/sample-date-field'

const focusRing =
  'focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus'
const inputClass = `min-h-11 w-full min-w-0 rounded-lg border border-alphi-line bg-alphi-surface px-2.5 text-sm text-alphi-ink ${focusRing}`
const pillBase = 'inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold'

type Phase = ReviewPhase

interface Props {
  studyId: string
  subjectId: string
  reportId: string
  subjectCode: string
  studyLabel: string
  status: 'pending_review' | 'confirmed' | 'rejected'
  content: LabReportContent
  /** La imagen se conserva después de revisar (política de conservación). */
  evidenceKept?: boolean
}

function StatusPill({ row }: { row: ReviewRow }) {
  if (rowProblem(row) === 'needs_decision') return <span className={`${pillBase} bg-alphi-dangersoft text-alphi-danger`}>Decidir</span>
  if (rowProblem(row) === 'reading_unset') return <span className={`${pillBase} bg-alphi-warningsoft text-alphi-warning`}>Revisar</span>
  if (row.reviewReason) return <span className={`${pillBase} bg-alphi-warningsoft text-alphi-warning`}>Revisar</span>
  if (row.sourceLine === null) return <span className={`${pillBase} bg-alphi-band text-alphi-inkmuted`}>Cargado a mano</span>
  if (row.isNewField) return <span className={`${pillBase} bg-alphi-accenttint text-alphi-accent`}>Campo nuevo</span>
  return <span className={`${pillBase} bg-alphi-disabledbg text-alphi-disabled`}>Leído</span>
}

const READER_NAMES: Record<string, string> = { reglas: 'reglas', anthropic: 'Claude', openai: 'OpenAI', google: 'Gemini' }
const readerName = (id: string) => READER_NAMES[id] ?? id

/** Cómo se leyó el informe y cuánto respaldo tiene cada valor. */
function readingSummary(content: LabReportContent): { text: string; warn: boolean } {
  const readers = content.readers
  if (content.source === 'image') {
    if (!readers || readers.second === null) {
      return { text: 'Leído de una imagen con una sola lectura: ningún valor está comprobado. Comparalos uno por uno con la imagen.', warn: true }
    }
    const same = readers.first === readers.second
    return {
      text: `Leído de una imagen dos veces${same ? ` (${readerName(readers.first)}, dos pasadas)` : ` (${readerName(readers.first)} y ${readerName(readers.second)})`}. ${
        readers.disagreements === 0 ? 'Las dos lecturas coinciden en todos los valores.' : readers.disagreements === 1 ? 'Un valor no coincide: hay que decidirlo.' : `${readers.disagreements} valores no coinciden: hay que decidirlos.`
      }`,
      warn: readers.disagreements > 0,
    }
  }
  if (readers?.second) {
    return { text: `Leído del texto del PDF por dos lecturas (reglas y ${readerName(readers.second)}). Cada valor figura tal cual en el informe.`, warn: false }
  }
  return { text: 'Leído del texto del PDF por reglas. Cada valor figura tal cual en el informe.', warn: false }
}

/**
 * Revisión de un informe de laboratorio: el texto del informe a la izquierda,
 * los campos a la derecha. Nada se guarda hasta que la persona confirma, y confirmar
 * guarda en Alphi: no envía nada a la historia clínica ni a otro sistema.
 */
export function LabReviewClient({ studyId, subjectId, reportId, subjectCode, studyLabel, status, content, evidenceKept = false }: Props) {
  const lines = useMemo(() => content.transcription.split('\n'), [content.transcription])
  const unparsed = useMemo(() => new Set(content.unparsedLines), [content.unparsedLines])
  const [rows, setRows] = useState<ReviewRow[]>(() => content.rows.map(toReviewRow))
  const [focusedLine, setFocusedLine] = useState<number | null>(null)
  const [phase, setPhase] = useState<Phase>(status === 'pending_review' ? 'editing' : status)
  // El resultado se muestra arriba y los botones están al pie de una lista larga:
  // después de confirmar o rechazar hay que llevar a la persona hasta el resultado.
  const topRef = useRef<HTMLDivElement>(null)
  const justActed = useRef(false)
  useEffect(() => {
    if (!justActed.current || phase === 'editing' || phase === 'saving') return
    justActed.current = false
    topRef.current?.scrollIntoView?.({ block: 'start' })
    topRef.current?.focus?.({ preventScroll: true })
  }, [phase])
  const [error, setError] = useState<string | null>(null)
  const [confirmingReject, setConfirmingReject] = useState(false)
  const [profileWarning, setProfileWarning] = useState(false)
  const [compared, setCompared] = useState(false)
  // La fecha de la muestra: el lector la propone y la persona la confirma, la cambia o declara que no figura (C4, D3).
  const [today] = useState(() => new Date().toISOString().slice(0, 10))
  const [sampleDate, setSampleDate] = useState(() => initialSampleDateField(content.transcription.split('\n'), today))
  const dateDecision = sampleDateDecision(sampleDate, today)
  /** La fecha con la que quedó guardado: la de recién, o la que trae un informe ya confirmado. Null: desconocida. */
  const [savedSampleDate, setSavedSampleDate] = useState<string | null>(content.sampleDate ?? null)
  const [exportNote, setExportNote] = useState<{ text: string; failed: boolean } | null>(null)
  const [downloading, setDownloading] = useState(false)
  const fromImage = content.source === 'image'
  const imagePages = fromImage ? (content.imagePages ?? 0) : 0
  const summary = readingSummary(content)

  const editable = phase === 'editing'
  const payload = toConfirmPayload(rows)
  const pendingDecisions = rows.filter((row) => {
    const problem = rowProblem(row)
    return problem === 'reading_unset' || problem === 'needs_decision'
  }).length
  const canConfirm = payload !== null && (!fromImage || compared) && dateDecision.ok
  const incomplete = rows.filter((row) => {
    const problem = rowProblem(row)
    return problem === 'missing_analyte' || problem === 'missing_value'
  }).length
  const base = `/api/studies/${studyId}/subjects/${subjectId}/lab-reports/${reportId}`

  // Hoy no hay ningún sistema de destino conectado: lo revisado queda en Alphi y se puede sacar a mano.
  const delivery = describeDelivery({ review: 'reviewed', connector: NO_DESTINATION, delivery: null })
  /** El texto se pide al servidor: es lo que quedó guardado, y pedirlo deja registro de la salida. */
  async function copyValues() {
    setExportNote(null)
    let serverFailed = false
    const text = fetch(`${base}/export?formato=texto`).then((response) => {
      if (!response.ok) {
        serverFailed = true
        throw new Error('export_failed')
      }
      return response.text()
    })
    const copied = await copyText(text)
    setExportNote(
      copied
        ? { text: `Copiado: ${rows.length} ${rows.length === 1 ? 'fila' : 'filas'} (analito, valor y unidad).`, failed: false }
        : { text: serverFailed ? 'No se pudo copiar. Probá de nuevo.' : 'El navegador no dejó copiar. Descargá el CSV.', failed: true },
    )
  }

  async function downloadCsv() {
    setDownloading(true)
    setExportNote(null)
    try {
      const response = await fetch(`${base}/export`)
      if (!response.ok) {
        setExportNote({ text: response.status === 409 ? 'Este estudio todavía no está revisado: recargá la página.' : 'No se pudo descargar. Probá de nuevo.', failed: true })
        return
      }
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement('a')
      link.href = url
      link.download = downloadName(response.headers.get('content-disposition'))
      link.click()
      URL.revokeObjectURL(url)
      setExportNote({ text: 'Descargado. El archivo tiene datos del sujeto: guardalo solo donde corresponda.', failed: false })
    } catch {
      setExportNote({ text: 'No se pudo descargar. Revisá la conexión y probá de nuevo.', failed: true })
    } finally {
      setDownloading(false)
    }
  }

  function update(key: string, change: (row: ReviewRow) => ReviewRow) {
    setRows((current) => current.map((row) => (row.key === key ? change(row) : row)))
  }

  async function send(action: 'confirm' | 'reject') {
    if (action === 'confirm' && !canConfirm) return
    setPhase('saving')
    setError(null)
    try {
      const response = await fetch(`${base}/${action}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body:
          action === 'confirm'
            ? JSON.stringify({ rows: payload, ...(fromImage ? { comparedWithImage: true } : {}), sampleDate: dateDecision.ok ? dateDecision.sampleDate : null })
            : undefined,
      })
      if (response.status === 409) {
        justActed.current = true
        setPhase('conflict')
        return
      }
      if (!response.ok) {
        setPhase('editing')
        setError(
          response.status === 400
            ? 'Hay una fila que no coincide con el informe. Revisá los valores corregidos y probá de nuevo.'
            : 'No se pudo guardar. Probá de nuevo.',
        )
        return
      }
      if (action === 'confirm') {
        const result: unknown = await response.json().catch(() => null)
        setProfileWarning(typeof result === 'object' && result !== null && (result as { profileUpdated?: unknown }).profileUpdated === false)
        setSavedSampleDate(dateDecision.ok ? dateDecision.sampleDate : null)
        justActed.current = true
        setPhase('confirmed')
      } else {
        justActed.current = true
        setPhase('rejected')
      }
    } catch {
      setPhase('editing')
      setError('No se pudo guardar. Revisá la conexión y probá de nuevo.')
    }
  }

  return (
    <div ref={topRef} tabIndex={-1} className="mx-auto flex max-w-7xl scroll-mt-24 flex-col gap-5 outline-hidden">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-alphi-inkmuted">
            <Link href="/laboratorios" className="underline">
              Laboratorios
            </Link>{' '}
            › Revisar estudio
          </p>
          <h1 className="mt-1 text-2xl font-bold text-alphi-ink">Revisar y confirmar</h1>
          <p className="mt-1 text-sm text-alphi-inkmuted">
            {subjectCode} · {studyLabel}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs font-semibold">
          <span className={`${pillBase} bg-alphi-accenttint text-alphi-accent`}>{rows.length} {rows.length === 1 ? 'campo' : 'campos'}</span>
          {pendingDecisions > 0 ? <span className={`${pillBase} bg-alphi-warningsoft text-alphi-warning`}>{pendingDecisions} para revisar</span> : null}
          {rows.some((row) => row.isNewField) ? (
            <span className={`${pillBase} bg-alphi-accenttint text-alphi-accent`}>{rows.filter((row) => row.isNewField).length} campos nuevos</span>
          ) : null}
        </div>
      </div>

      {phase === 'editing' || phase === 'saving' ? (
        <p className={`rounded-2xl px-5 py-3 text-sm ${summary.warn ? 'bg-alphi-warningsoft text-alphi-warning' : 'bg-alphi-accenttint text-alphi-accent'}`}>{summary.text}</p>
      ) : null}

      {phase === 'confirmed' ? (
        <div role="status" className="rounded-2xl bg-alphi-accenttint px-5 py-4 text-sm text-alphi-accent">
          <p className="font-semibold">{delivery.label}</p>
          <p className="mt-0.5">{delivery.detail}</p>
          <p className="mt-0.5" data-testid="fecha-muestra-guardada">
            Fecha de la muestra: {savedSampleDate ? savedSampleDate.split('-').reverse().join('/') : 'desconocida'}.
          </p>
          {profileWarning ? (
            <p className="mt-1 text-alphi-warning">El estudio quedó confirmado, pero no se pudo actualizar el perfil de screening del sujeto. Avisá a soporte.</p>
          ) : null}
          <p className="mt-2 flex flex-wrap gap-4 font-semibold">
            <Link href="/laboratorios" className="underline">Volver a Laboratorios</Link>
            <Link href={`/studies/${studyId}/subjects/${subjectId}`} className="underline">Ver la ficha del sujeto</Link>
            <Link href="/laboratorios/cargar" className="underline">Cargar otro estudio</Link>
          </p>
          {delivery.canExport ? (
            <div className="mt-4 border-t border-alphi-accent/20 pt-3">
              <p>Para llevarlo a otro sistema a mano:</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={downloading}
                  className={`inline-flex min-h-11 items-center gap-2 rounded-lg border-[1.5px] border-alphi-accent bg-alphi-surface px-4 text-sm font-semibold text-alphi-accent hover:bg-alphi-accenttint disabled:opacity-50 ${focusRing}`}
                  onClick={() => void downloadCsv()}
                >
                  <Download aria-hidden="true" className="h-4 w-4" />
                  {downloading ? 'Descargando…' : 'Descargar CSV'}
                </button>
                <button
                  type="button"
                  className={`inline-flex min-h-11 items-center gap-2 rounded-lg border-[1.5px] border-alphi-accent bg-alphi-surface px-4 text-sm font-semibold text-alphi-accent hover:bg-alphi-accenttint ${focusRing}`}
                  onClick={() => void copyValues()}
                >
                  <Copy aria-hidden="true" className="h-4 w-4" />
                  Copiar valores
                </button>
              </div>
              <p aria-live="polite" className={`mt-2 min-h-5 ${exportNote?.failed ? 'font-semibold text-alphi-danger' : ''}`}>
                {exportNote?.text ?? ''}
              </p>
            </div>
          ) : null}
        </div>
      ) : null}
      {phase === 'rejected' ? (
        <p role="status" className="rounded-2xl bg-alphi-band px-5 py-4 text-sm font-semibold text-alphi-inkmuted">
          Estudio rechazado. No se guardó ningún valor en Alphi.{' '}
          <Link href="/laboratorios" className="underline">Volver a Laboratorios</Link>
        </p>
      ) : null}
      {phase === 'conflict' ? (
        <p role="alert" className="rounded-2xl bg-alphi-warningsoft px-5 py-4 text-sm font-semibold text-alphi-warning">
          Este estudio ya fue revisado por otra persona. Recargá la página para ver cómo quedó.
        </p>
      ) : null}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <section className="rounded-2xl border border-alphi-line bg-alphi-surface p-4 shadow-b-card" aria-labelledby="informe-original">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 id="informe-original" className="text-base font-semibold text-alphi-ink">{fromImage ? 'Imagen y transcripción' : 'Texto del informe'}</h2>
            <span className="text-xs text-alphi-inkmuted">
              {fromImage ? 'La imagen es la fuente; la transcripción es lo que leyó el programa' : 'Tal cual figura; el encabezado con datos personales se omitió'}
            </span>
          </div>
          {imagePages > 0 && (phase === 'editing' || phase === 'saving' || evidenceKept) ? (
            <div className="mb-3 flex max-h-[60vh] flex-col gap-3 overflow-auto rounded-xl bg-alphi-band p-2">
              {Array.from({ length: imagePages }, (_, index) => index + 1).map((page) => (
                <figure key={page} className="flex flex-col gap-1">
                  <img src={`${base}/image/${page}`} alt={`Hoja ${page} del informe, recortada`} className="w-full rounded-lg border border-alphi-line bg-alphi-surface" />
                  <figcaption className="flex items-center justify-between text-xs text-alphi-inkmuted">
                    <span>Hoja {page} de {imagePages}</span>
                    <a href={`${base}/image/${page}`} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 font-semibold text-alphi-accent underline ${focusRing}`}>
                      <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
                      Abrir en grande
                    </a>
                  </figcaption>
                </figure>
              ))}
            </div>
          ) : null}
          <ol className="max-h-[70vh] overflow-auto rounded-xl bg-alphi-band p-3 font-mono text-[13px] leading-6 text-alphi-ink">
            {lines.map((line, index) => (
              <li
                key={index}
                className={`whitespace-pre-wrap rounded px-2 ${
                  focusedLine === index
                    ? 'bg-alphi-warningsoft outline-solid outline-2 outline-alphi-warning'
                    : unparsed.has(index)
                      ? 'border-l-4 border-alphi-warning bg-alphi-surface'
                      : ''
                }`}
              >
                {line.length > 0 ? line : ' '}
              </li>
            ))}
          </ol>
          {content.unparsedLines.length > 0 ? (
            <p className="mt-2 text-sm text-alphi-warning">
              {content.unparsedLines.length} {content.unparsedLines.length === 1 ? 'renglón con números no se interpretó' : 'renglones con números no se interpretaron'} (borde
              ámbar). Si alguno es un resultado, agregalo con “Agregar campo”.
            </p>
          ) : null}
        </section>

        <section className="min-w-0 rounded-2xl border border-alphi-line bg-alphi-surface p-4 shadow-b-card" aria-labelledby="campos-leidos">
          <h2 id="campos-leidos" className="mb-3 text-base font-semibold text-alphi-ink">Campos</h2>
          <ul className="flex flex-col gap-3">
            {rows.map((row) => {
              const choices = readingChoices(row.printedValue)
              const problem = rowProblem(row)
              return (
                <li
                  key={row.key}
                  className={`rounded-xl border p-3 ${
                    problem === 'needs_decision' ? 'border-alphi-danger bg-alphi-dangersoft' : problem === 'reading_unset' || row.reviewReason ? 'border-alphi-warning bg-alphi-warningsoft' : 'border-alphi-line'
                  }`}
                  onFocusCapture={() => setFocusedLine(row.sourceLine)}
                  onMouseEnter={() => setFocusedLine(row.sourceLine)}
                >
                  <div className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)]">
                    <label className="flex flex-col gap-1 text-xs font-semibold text-alphi-inkmuted">
                      Analito
                      <input className={inputClass} value={row.analyte} disabled={!editable} maxLength={120} onChange={(event) => update(row.key, (current) => ({ ...current, analyte: event.target.value }))} />
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-semibold text-alphi-inkmuted">
                      Valor impreso
                      <input className={inputClass} value={row.printedValue} disabled={!editable} maxLength={60} onChange={(event) => update(row.key, (current) => withPrintedValue(current, event.target.value, lines))} />
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-semibold text-alphi-inkmuted">
                      Unidad
                      <input className={inputClass} value={row.unit} disabled={!editable} maxLength={20} onChange={(event) => update(row.key, (current) => ({ ...current, unit: event.target.value }))} />
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-semibold text-alphi-inkmuted">
                      Rango de referencia
                      <input className={inputClass} value={row.referenceRange} disabled={!editable} maxLength={120} onChange={(event) => update(row.key, (current) => ({ ...current, referenceRange: event.target.value }))} />
                    </label>
                  </div>

                  {row.needsDecision ? (
                    <fieldset className="mt-3">
                      <legend className="text-sm font-semibold text-alphi-danger">{row.reviewReason ?? 'Las lecturas no coinciden: compará con el informe.'}</legend>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {[row.printedValue, ...(row.alternative ? [row.alternative] : [])].map((option) => (
                          <button
                            key={option}
                            type="button"
                            disabled={!editable}
                            className={`inline-flex min-h-11 items-center rounded-lg border-[1.5px] border-alphi-accent bg-alphi-surface px-4 text-sm font-semibold text-alphi-accent hover:bg-alphi-accenttint ${focusRing}`}
                            onClick={() => update(row.key, (current) => decideValue(current, option, lines))}
                          >
                            {row.alternative ? `Es ${option.trim()}` : `Lo comparé: es ${option.trim()}`}
                          </button>
                        ))}
                      </div>
                      <p className="mt-2 text-xs text-alphi-inkmuted">Si no es ninguno, corregí el valor a mano.</p>
                    </fieldset>
                  ) : row.reviewReason && choices.length === 0 ? (
                    <p className="mt-3 text-sm text-alphi-warning">{row.reviewReason}</p>
                  ) : null}

                  {!row.needsDecision && choices.length > 0 ? (
                    <fieldset className="mt-3">
                      <legend className="text-sm font-semibold text-alphi-warning">“{row.printedValue.trim()}” se puede leer de dos formas. ¿Cuál es?</legend>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {choices.map((choice) => (
                          <button
                            key={choice}
                            type="button"
                            disabled={!editable}
                            aria-pressed={row.reading === choice}
                            className={`inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-semibold ${focusRing} ${
                              row.reading === choice ? 'bg-alphi-accent text-alphi-onaccent' : 'border-[1.5px] border-alphi-accent bg-alphi-surface text-alphi-accent'
                            }`}
                            onClick={() => update(row.key, (current) => ({ ...current, reading: choice }))}
                          >
                            {formatReading(choice)}
                          </button>
                        ))}
                      </div>
                    </fieldset>
                  ) : null}

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusPill row={row} />
                      {row.isNewField && row.sourceLine !== null && newFieldNote(phase) ? <span className="text-xs text-alphi-inkmuted">{newFieldNote(phase)}</span> : null}
                      {problem === 'missing_analyte' || problem === 'missing_value' ? <span className="text-xs text-alphi-danger">Completá el analito y el valor.</span> : null}
                    </div>
                    {editable ? (
                      <button
                        type="button"
                        className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-alphi-danger hover:bg-alphi-dangersoft ${focusRing}`}
                        onClick={() => setRows((current) => current.filter((entry) => entry.key !== row.key))}
                      >
                        <Trash2 aria-hidden="true" className="h-4 w-4" />
                        Quitar
                      </button>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>

          {editable ? (
            <button
              type="button"
              className={`mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg border-[1.5px] border-dashed border-alphi-accent px-4 text-sm font-semibold text-alphi-accent hover:bg-alphi-accenttint ${focusRing}`}
              onClick={() => setRows((current) => [...current, emptyManualRow()])}
            >
              <Plus aria-hidden="true" className="h-4 w-4" />
              Agregar campo
            </button>
          ) : null}

          {error ? (
            <p role="alert" className="mt-3 rounded-xl bg-alphi-dangersoft px-4 py-3 text-sm text-alphi-danger">
              {error}
            </p>
          ) : null}

          {editable || phase === 'saving' ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-alphi-line pt-4">
              {confirmingReject ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-alphi-danger">¿Rechazar el estudio? No se guarda ningún valor.</span>
                  <button type="button" disabled={phase === 'saving'} className={`inline-flex min-h-11 items-center rounded-lg bg-alphi-danger px-4 text-sm font-semibold text-alphi-onaccent disabled:opacity-50 ${focusRing}`} onClick={() => void send('reject')}>
                    Sí, rechazar
                  </button>
                  <button type="button" className={`inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-semibold text-alphi-ink ${focusRing}`} onClick={() => setConfirmingReject(false)}>
                    Cancelar
                  </button>
                </div>
              ) : (
                <button type="button" disabled={phase === 'saving'} className={`inline-flex min-h-11 items-center rounded-lg border-[1.5px] border-alphi-danger bg-alphi-surface px-4 text-sm font-semibold text-alphi-danger disabled:opacity-50 ${focusRing}`} onClick={() => setConfirmingReject(true)}>
                  Rechazar estudio
                </button>
              )}
              <div className="flex flex-col items-end gap-2">
                <div className="flex max-w-sm flex-col items-end gap-1 text-sm text-alphi-ink">
                  <label className="flex items-center gap-2">
                    <span className="font-semibold">Fecha de la muestra</span>
                    <input
                      type="date"
                      max={sampleDateMax(today)}
                      value={sampleDate.unknown ? '' : sampleDate.value}
                      disabled={phase === 'saving' || sampleDate.unknown}
                      aria-describedby="fecha-muestra-ayuda"
                      aria-invalid={!dateDecision.ok && dateDecision.reason === 'invalid'}
                      className={`min-h-11 rounded-lg border border-alphi-line bg-alphi-surface px-2 text-sm text-alphi-ink disabled:opacity-50 ${focusRing}`}
                      onChange={(event) => setSampleDate((current) => ({ ...current, value: event.target.value }))}
                    />
                  </label>
                  <label className="flex cursor-pointer items-start gap-2">
                    <input
                      type="checkbox"
                      className={`mt-0.5 h-5 w-5 shrink-0 accent-alphi-accent ${focusRing}`}
                      checked={sampleDate.unknown}
                      disabled={phase === 'saving'}
                      onChange={(event) => setSampleDate((current) => ({ ...current, unknown: event.target.checked }))}
                    />
                    <span>El informe no trae la fecha de la muestra.</span>
                  </label>
                  <p id="fecha-muestra-ayuda" className="text-right text-xs text-alphi-inkmuted">
                    {sampleDateHelp(sampleDate)}
                  </p>
                </div>
                {fromImage ? (
                  <label className="flex max-w-sm cursor-pointer items-start gap-2 text-sm text-alphi-ink">
                    <input type="checkbox" className={`mt-0.5 h-5 w-5 shrink-0 accent-alphi-accent ${focusRing}`} checked={compared} disabled={phase === 'saving'} onChange={(event) => setCompared(event.target.checked)} />
                    <span>Comparé cada valor con la imagen del informe.</span>
                  </label>
                ) : null}
                <button
                  type="button"
                  disabled={!canConfirm || phase === 'saving'}
                  aria-describedby="confirmar-ayuda"
                  className={`inline-flex min-h-11 items-center rounded-lg bg-alphi-accent px-5 text-sm font-semibold text-alphi-onaccent hover:bg-alphi-accenthover disabled:opacity-50 ${focusRing}`}
                  onClick={() => void send('confirm')}
                >
                  {phase === 'saving' ? 'Guardando…' : `Confirmar ${rows.length} ${rows.length === 1 ? 'valor' : 'valores'}`}
                </button>
                <p id="confirmar-ayuda" className="text-xs text-alphi-inkmuted">
                  {pendingDecisions > 0
                    ? `Falta decidir ${pendingDecisions === 1 ? 'un valor' : `${pendingDecisions} valores`}.`
                    : fromImage && !compared && payload !== null
                      ? 'Falta marcar que comparaste los valores con la imagen.'
                    : !dateDecision.ok && payload !== null
                      ? dateDecision.reason === 'missing'
                        ? 'Falta la fecha de la muestra: escribila o marcá que el informe no la trae.'
                        : 'La fecha de la muestra no puede ser futura.'
                    : incomplete > 0
                      ? 'Hay campos sin completar.'
                      : rows.length === 0
                        ? 'No hay campos para confirmar.'
                        : 'Al confirmar, los valores quedan guardados en Alphi con tu usuario, fecha y hora. No se envían a la historia clínica.'}
                </p>
              </div>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  )
}
