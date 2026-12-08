'use client'

import { useState, useCallback, useEffect } from 'react'
import Link from 'next/link'
import type { StudySpec, StudyEndpoint, StudyVisit } from '@ichtys/ingestion'
import type { MedicalAnnotation } from '@ichtys/rag/medical-annotator'
import type { AnnotatedCriterion } from '../../app/(app)/studies/[id]/spec/page'
import type { SpecDiff, CriterionDiff, EndpointDiff, VisitDiff } from '../../lib/spec-diff'
import {
  VisitWindowFields,
  VisitWindowText,
  visitWindowFromDraft,
  windowDraftFromVisit,
} from './visit-window-fields'

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

const SPEC_GROUP_LABELS: Record<string, string> = {
  identification: 'Identificación',
  eligibility: 'Elegibilidad',
  endpoints: 'Endpoints',
  visits: 'Visitas',
}

/** El grupo en palabras para la confirmación de aprobar (recorrido 19/11, R-12). */
export function specGroupLabel(group: string): string {
  return SPEC_GROUP_LABELS[group] ?? 'otra sección'
}

/** Lo que ve la persona cuando el servidor no aprueba la spec. */
export function specApproveErrorText(status: number): string {
  if (status === 401) return 'Sesión expirada. Volvé a iniciar sesión.'
  if (status === 403 || status === 404) return 'Tu rol no puede aprobar la spec de este estudio.'
  if (status === 429) return 'Hiciste muchos cambios seguidos. Esperá un minuto e intentá de nuevo.'
  return 'No se pudo aprobar la spec. Intentá de nuevo en unos minutos.'
}

interface SpecReviewProps {
  specId: string
  studyId: string
  version: number
  status: 'draft' | 'approved' | 'superseded'
  extractionModel: string
  createdAt: string
  spec: StudySpec
  annotatedInclusion: AnnotatedCriterion[]
  annotatedExclusion: AnnotatedCriterion[]
  /** ID del spec aprobado que este draft reemplaza — indica posible enmienda. */
  previousApprovedSpecId?: string | null
}

// ---------------------------------------------------------------------------
// Constants & helpers
// ---------------------------------------------------------------------------

const SNOMED_URL = 'https://browser.ihtsdotools.org/?perspective=full&conceptId1='
const LOINC_URL  = 'https://loinc.org/'

const CONFIDENCE_CONFIG = {
  high:   { dot: 'bg-alphi-sage',  label: 'Alta',  ring: 'ring-alphi-sage/30'  },
  medium: { dot: 'bg-alphi-amber', label: 'Media', ring: 'ring-alphi-amber/30' },
  low:    { dot: 'bg-alphi-rose',  label: 'Baja',  ring: 'ring-alphi-rose/30'  },
}

const ENDPOINT_CONFIG = {
  primary:     { bg: 'bg-alphi-navy',  text: 'text-white',       label: 'Primario'     },
  secondary:   { bg: 'bg-alphi-teallit', text: 'text-alphi-teal', label: 'Secundario'   },
  exploratory: { bg: 'bg-amber-50',    text: 'text-alphi-amber', label: 'Exploratorio' },
}

const STATUS_CONFIG = {
  draft:      { bg: 'bg-amber-50 border-amber-200',  text: 'text-amber-700',  icon: '⚠', label: 'Borrador — Requiere revisión humana' },
  approved:   { bg: 'bg-emerald-50 border-emerald-200', text: 'text-alphi-sage', icon: '✓', label: 'Aprobado' },
  superseded: { bg: 'bg-alphi-slate border-alphi-border', text: 'text-alphi-muted', icon: '↩', label: 'Reemplazado por versión más reciente' },
}

/** Deduplicate annotations by code, keeping first occurrence. */
function dedupe(anns: MedicalAnnotation[]): MedicalAnnotation[] {
  const seen = new Set<string>()
  return anns.filter((a) => {
    if (seen.has(a.code)) return false
    seen.add(a.code)
    return true
  })
}

/** Build "Preguntar a ALPHI" URL for a criterion. */
function askAlphiUrl(studyId: string, text: string): string {
  const q = `Según el protocolo, explícame este criterio: "${text.slice(0, 200)}${text.length > 200 ? '…' : ''}"`
  return `/studies/${studyId}/chat?q=${encodeURIComponent(q)}`
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function ConfidenceDot({ confidence }: { confidence: 'high' | 'medium' | 'low' }) {
  const { dot, label } = CONFIDENCE_CONFIG[confidence]
  return (
    <span
      title={`Confianza de extracción: ${label}`}
      className="flex items-center gap-1 text-xs text-alphi-muted"
    >
      <span className={`inline-block h-1.5 w-1.5 rounded-full ${dot}`} />
      {label}
    </span>
  )
}

function SourcePagesBadge({ pages }: { pages: number[] }) {
  if (pages.length === 0) {
    return <span className="font-mono text-[10px] text-alphi-border tracking-tight">sin fuente</span>
  }
  return (
    <span className="font-mono text-[10px] text-alphi-muted tracking-tight">
      p.{pages.join(',')}
    </span>
  )
}

function CodingChip({ annotation }: { annotation: MedicalAnnotation }) {
  const isSnomed = annotation.system === 'SNOMED-CT'
  const href = isSnomed
    ? `${SNOMED_URL}${annotation.code}`
    : `${LOINC_URL}${annotation.code}`
  const colorClass = isSnomed
    ? 'bg-alphi-teallit text-alphi-teal border-alphi-teal/20 hover:bg-alphi-teal/20'
    : 'bg-emerald-50 text-alphi-sage border-alphi-sage/20 hover:bg-alphi-sage/10'

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={`${annotation.system}: ${annotation.display}\n${annotation.code}`}
      className={[
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5',
        'text-[10px] font-medium transition-colors cursor-pointer',
        colorClass,
      ].join(' ')}
    >
      <span className="font-mono opacity-60">{annotation.system === 'SNOMED-CT' ? 'S' : 'L'}</span>
      <span className="max-w-[120px] truncate">{annotation.display}</span>
    </a>
  )
}

// ---------------------------------------------------------------------------
// CriteriaCard — with inline editing
// ---------------------------------------------------------------------------

function CriteriaCard({
  criterion,
  studyId,
  isDraft,
  onSave,
}: {
  criterion: AnnotatedCriterion
  studyId: string
  /** Only show edit controls when spec is still in draft */
  isDraft: boolean
  /** Called with the new text; should throw on API error */
  onSave: (newText: string) => Promise<void>
}) {
  const [hovered, setHovered]     = useState(false)
  const [editing, setEditing]     = useState(false)
  const [draftText, setDraftText] = useState(criterion.text)
  const [saving, setSaving]       = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const codes = dedupe(criterion.annotations)

  // Sync displayed text with parent state changes (e.g. after save)
  // criterion.text is the source of truth from parent
  const displayText = editing ? draftText : criterion.text

  function handleEditStart() {
    setDraftText(criterion.text)
    setSaveError(null)
    setEditing(true)
  }

  function handleCancel() {
    setDraftText(criterion.text)
    setSaveError(null)
    setEditing(false)
  }

  async function handleSave() {
    const trimmed = draftText.trim()
    if (!trimmed) return
    if (trimmed === criterion.text.trim()) {
      setEditing(false)
      return
    }
    setSaving(true)
    setSaveError(null)
    try {
      await onSave(trimmed)
      setEditing(false)
    } catch {
      setSaveError('Error al guardar. Intentá de nuevo.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <li
      className={[
        'group relative rounded-lg border transition-all duration-150',
        editing
          ? 'border-alphi-teal/60 bg-alphi-teallit/20 shadow-alphi-card'
          : hovered
            ? 'border-alphi-teal/40 bg-alphi-teallit/30 shadow-alphi-card'
            : 'border-alphi-border bg-white',
      ].join(' ')}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div className="flex gap-3 px-4 py-3">
        {/* Criterion number */}
        {/* Numeraciones compuestas ("3 [Participantes con T2D - bullet 1]") deben envolver dentro del badge, no desbordarlo. */}
        <span
          title={criterion.number}
          className="shrink-0 mt-0.5 inline-flex min-h-6 min-w-7 max-w-26 items-center justify-center whitespace-normal wrap-break-word rounded-sm bg-alphi-slate px-1.5 py-0.5 text-center font-mono text-[11px] font-semibold leading-tight text-alphi-muted"
        >
          {criterion.number}
        </span>

        <div className="flex-1 min-w-0 space-y-2">
          {/* Criterion text or textarea */}
          {editing ? (
            <textarea
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              rows={Math.max(3, Math.ceil(draftText.length / 80))}
              className={[
                'w-full rounded-md border px-3 py-2 text-sm leading-relaxed text-alphi-navy',
                'border-alphi-teal/40 bg-white focus:border-alphi-teal focus:outline-hidden',
                'resize-y placeholder:text-alphi-muted',
              ].join(' ')}
              autoFocus
              disabled={saving}
              onKeyDown={(e) => {
                if (e.key === 'Escape') handleCancel()
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void handleSave()
              }}
            />
          ) : (
            <p className="text-sm leading-relaxed text-alphi-navy wrap-break-word">{displayText}</p>
          )}

          {/* Error message */}
          {saveError && (
            <p className="text-xs text-alphi-rose">{saveError}</p>
          )}

          {/* SNOMED / LOINC chips — keep visible even in edit mode */}
          {codes.length > 0 && !editing && (
            <div className="flex flex-wrap gap-1">
              {codes.map((ann) => (
                <CodingChip key={ann.code} annotation={ann} />
              ))}
            </div>
          )}

          {/* Metadata row */}
          <div className="flex items-center gap-3">
            <ConfidenceDot confidence={criterion.confidence} />
            <SourcePagesBadge pages={criterion.sourcePages} />
          </div>

          {/* Edit action buttons (shown below text when in editing mode) */}
          {editing && (
            <div className="flex items-center gap-2 pt-1">
              <button
                onClick={() => void handleSave()}
                disabled={saving || !draftText.trim()}
                className={[
                  'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5',
                  'text-xs font-semibold text-white bg-alphi-navy',
                  'hover:bg-alphi-navydim transition-colors',
                  'disabled:opacity-50 disabled:cursor-not-allowed',
                ].join(' ')}
              >
                {saving ? 'Guardando…' : '✓ Guardar'}
              </button>
              <button
                onClick={handleCancel}
                disabled={saving}
                className={[
                  'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5',
                  'text-xs font-semibold text-alphi-muted border border-alphi-border',
                  'bg-white hover:bg-alphi-slate transition-colors',
                  'disabled:opacity-50 disabled:cursor-not-allowed',
                ].join(' ')}
              >
                Cancelar
              </button>
              <span className="text-[10px] text-alphi-muted">⌘↵ para guardar · Esc para cancelar</span>
            </div>
          )}
        </div>

        {/* Right-side action buttons — visible on hover, hidden in edit mode */}
        {!editing && (
          <div
            className={[
              'shrink-0 self-center flex flex-col gap-1.5 transition-opacity duration-150',
              hovered ? 'opacity-100' : 'opacity-0',
            ].join(' ')}
          >
            {/* Edit button — only for drafts */}
            {isDraft && (
              <button
                onClick={handleEditStart}
                title="Editar criterio"
                className={[
                  'inline-flex items-center gap-1 rounded-md px-2.5 py-1.5',
                  'text-xs font-semibold text-alphi-navy border border-alphi-border',
                  'bg-white hover:bg-alphi-slate transition-colors whitespace-nowrap',
                ].join(' ')}
              >
                ✎ Editar
              </button>
            )}

            {/* Ask ALPHI button */}
            <Link
              href={askAlphiUrl(studyId, criterion.text)}
              className={[
                'inline-flex items-center gap-1 rounded-md px-2.5 py-1.5',
                'text-xs font-semibold text-alphi-teal border border-alphi-teal/30',
                'bg-white hover:bg-alphi-teallit transition-colors whitespace-nowrap',
              ].join(' ')}
            >
              Preguntar a ALPHI
              <span className="text-[10px]">→</span>
            </Link>
          </div>
        )}
      </div>
    </li>
  )
}

function CriteriaSection({
  items,
  label,
  icon,
  studyId,
  borderColor,
  isDraft,
  onSaveCriterion,
}: {
  items: AnnotatedCriterion[]
  label: string
  icon: string
  studyId: string
  borderColor: string
  isDraft: boolean
  onSaveCriterion: (index: number, newText: string) => Promise<void>
}) {
  if (items.length === 0) {
    return (
      <div className="rounded-lg border border-alphi-border bg-alphi-slate px-4 py-6 text-center text-sm text-alphi-muted">
        Sin criterios extraídos para esta sección.
      </div>
    )
  }

  return (
    <div className="space-y-2">
      <div className={`flex items-center gap-2 border-l-2 pl-3 ${borderColor}`}>
        <span className="text-base leading-none">{icon}</span>
        <h3 className="text-sm font-bold text-alphi-navy">
          {label}
          <span className="ml-2 font-normal text-alphi-muted">({items.length})</span>
        </h3>
        {isDraft && (
          <span className="ml-1 text-[10px] text-alphi-muted">
            — pasá el cursor sobre un criterio para editarlo
          </span>
        )}
      </div>
      <ol className="space-y-2">
        {items.map((c, i) => (
          <CriteriaCard
            key={i}
            criterion={c}
            studyId={studyId}
            isDraft={isDraft}
            onSave={(newText) => onSaveCriterion(i, newText)}
          />
        ))}
      </ol>
    </div>
  )
}

// ---------------------------------------------------------------------------
// EndpointRow — with inline editing
// ---------------------------------------------------------------------------

function EndpointRow({
  endpoint,
  index,
  isDraft,
  onSave,
}: {
  endpoint: StudyEndpoint
  index: number
  isDraft: boolean
  onSave: (index: number, updated: Pick<StudyEndpoint, 'objective' | 'endpoint'>) => Promise<void>
}) {
  const [hovered, setHovered]         = useState(false)
  const [editing, setEditing]         = useState(false)
  const [draftObjective, setDraftObjective] = useState(endpoint.objective)
  const [draftEndpoint, setDraftEndpoint]   = useState(endpoint.endpoint)
  const [saving, setSaving]           = useState(false)
  const [saveError, setSaveError]     = useState<string | null>(null)

  const cfg = ENDPOINT_CONFIG[endpoint.type]

  function handleEditStart() {
    setDraftObjective(endpoint.objective)
    setDraftEndpoint(endpoint.endpoint)
    setSaveError(null)
    setEditing(true)
  }

  function handleCancel() {
    setDraftObjective(endpoint.objective)
    setDraftEndpoint(endpoint.endpoint)
    setSaveError(null)
    setEditing(false)
  }

  async function handleSave() {
    const obj = draftObjective.trim()
    const ep  = draftEndpoint.trim()
    if (!obj || !ep) return
    if (obj === endpoint.objective.trim() && ep === endpoint.endpoint.trim()) {
      setEditing(false)
      return
    }
    setSaving(true)
    setSaveError(null)
    try {
      await onSave(index, { objective: obj, endpoint: ep })
      setEditing(false)
    } catch {
      setSaveError('Error al guardar. Intentá de nuevo.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <tr
      className={[
        'align-top transition-colors',
        editing ? 'bg-alphi-teallit/20' : hovered ? 'bg-alphi-slate/50' : '',
      ].join(' ')}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <td className="px-4 py-3 align-top">
        <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${cfg.bg} ${cfg.text}`}>
          {cfg.label}
        </span>
      </td>

      {editing ? (
        <>
          <td className="px-4 py-3" colSpan={2}>
            <div className="space-y-2">
              <div>
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-alphi-muted">Objetivo</p>
                <textarea
                  value={draftObjective}
                  onChange={(e) => setDraftObjective(e.target.value)}
                  rows={Math.max(2, Math.ceil(draftObjective.length / 80))}
                  disabled={saving}
                  autoFocus
                  className="w-full rounded-md border border-alphi-teal/40 bg-white px-3 py-2 text-sm leading-relaxed text-alphi-navy focus:border-alphi-teal focus:outline-hidden resize-y"
                  onKeyDown={(e) => { if (e.key === 'Escape') handleCancel() }}
                />
              </div>
              <div>
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-alphi-muted">Criterio de valoración</p>
                <textarea
                  value={draftEndpoint}
                  onChange={(e) => setDraftEndpoint(e.target.value)}
                  rows={Math.max(2, Math.ceil(draftEndpoint.length / 80))}
                  disabled={saving}
                  className="w-full rounded-md border border-alphi-teal/40 bg-white px-3 py-2 text-sm leading-relaxed text-alphi-navy focus:border-alphi-teal focus:outline-hidden resize-y"
                  onKeyDown={(e) => { if (e.key === 'Escape') handleCancel() }}
                />
              </div>
              {saveError && <p className="text-xs text-alphi-rose">{saveError}</p>}
              <div className="flex items-center gap-2">
                <button
                  onClick={() => void handleSave()}
                  disabled={saving || !draftObjective.trim() || !draftEndpoint.trim()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-alphi-navy px-3 py-1.5 text-xs font-semibold text-white hover:bg-alphi-navydim disabled:cursor-not-allowed disabled:opacity-50 transition-colors"
                >
                  {saving ? 'Guardando…' : '✓ Guardar'}
                </button>
                <button
                  onClick={handleCancel}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-md border border-alphi-border bg-white px-3 py-1.5 text-xs font-semibold text-alphi-muted hover:bg-alphi-slate disabled:opacity-50 transition-colors"
                >
                  Cancelar
                </button>
                <span className="text-[10px] text-alphi-muted">Esc para cancelar</span>
              </div>
            </div>
          </td>
        </>
      ) : (
        <>
          <td className="px-4 py-3 align-top text-alphi-navy leading-relaxed wrap-break-word">{endpoint.objective}</td>
          <td className="px-4 py-3 align-top text-alphi-muted leading-relaxed wrap-break-word">{endpoint.endpoint}</td>
        </>
      )}

      <td className="px-4 py-3 align-top">
        <div className="flex flex-col gap-1">
          <ConfidenceDot confidence={endpoint.confidence} />
          <SourcePagesBadge pages={endpoint.sourcePages} />
          {isDraft && !editing && (
            <button
              onClick={handleEditStart}
              className={[
                'mt-1 inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold',
                'border border-alphi-border bg-white text-alphi-navy hover:bg-alphi-slate transition-colors',
                'whitespace-nowrap',
                hovered ? 'opacity-100' : 'opacity-0',
              ].join(' ')}
            >
              ✎ Editar
            </button>
          )}
        </div>
      </td>
    </tr>
  )
}

function EndpointsTable({
  endpoints,
  isDraft,
  onSaveEndpoint,
}: {
  endpoints: StudyEndpoint[]
  isDraft: boolean
  onSaveEndpoint: (index: number, updated: Pick<StudyEndpoint, 'objective' | 'endpoint'>) => Promise<void>
}) {
  if (endpoints.length === 0) {
    return (
      <div className="rounded-lg border border-alphi-border bg-alphi-slate px-4 py-6 text-center text-sm text-alphi-muted">
        Sin endpoints extraídos.
      </div>
    )
  }

  return (
    <div className="max-h-[70vh] overflow-x-auto overflow-y-auto rounded-lg border border-alphi-border">
      <table className="w-full min-w-[720px] table-fixed text-sm">
        <colgroup>
          <col className="w-[12%]" />
          <col className="w-[32%]" />
          <col className="w-[38%]" />
          <col className="w-[18%]" />
        </colgroup>
        <thead className="sticky top-0 z-10">
          <tr className="border-b border-alphi-border bg-alphi-slate text-left">
            <th className="px-4 py-2.5 text-xs font-semibold text-alphi-muted uppercase tracking-wide">Tipo</th>
            <th className="px-4 py-2.5 text-xs font-semibold text-alphi-muted uppercase tracking-wide">Objetivo</th>
            <th className="px-4 py-2.5 text-xs font-semibold text-alphi-muted uppercase tracking-wide">Criterio de valoración</th>
            <th className="px-4 py-2.5 text-xs font-semibold text-alphi-muted uppercase tracking-wide">Fuente</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-alphi-border bg-white">
          {endpoints.map((e, i) => (
            <EndpointRow
              key={i}
              endpoint={e}
              index={i}
              isDraft={isDraft}
              onSave={onSaveEndpoint}
            />
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ---------------------------------------------------------------------------
// VisitRow — with inline editing
// ---------------------------------------------------------------------------

type VisitDraft = {
  name: string
  label: string
  day: string
  windowBefore: string
  windowAfter: string
  procedures: string // CSV string; split on save
}

function visitDraftFrom(visit: StudyVisit): VisitDraft {
  const window = windowDraftFromVisit(visit)
  return {
    name: visit.name,
    label: visit.label ?? '',
    day: visit.day !== null && visit.day !== undefined ? String(visit.day) : '',
    windowBefore: window.before,
    windowAfter: window.after,
    procedures: visit.procedures.join(', '),
  }
}

function VisitRow({
  visit,
  index,
  isDraft,
  onSave,
}: {
  visit: StudyVisit
  index: number
  isDraft: boolean
  onSave: (index: number, updated: Partial<StudyVisit>) => Promise<void>
}) {
  const [hovered, setHovered]   = useState(false)
  const [editing, setEditing]   = useState(false)
  const [draft, setDraft]       = useState<VisitDraft>(() => visitDraftFrom(visit))
  const [saving, setSaving]     = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  function handleEditStart() {
    setDraft(visitDraftFrom(visit))
    setSaveError(null)
    setEditing(true)
  }

  function handleCancel() {
    setSaveError(null)
    setEditing(false)
  }

  async function handleSave() {
    if (!draft.name.trim()) return
    const window = visitWindowFromDraft(draft.windowBefore, draft.windowAfter)
    if (!window.ok) {
      setSaveError(window.error)
      return
    }
    const updated: Partial<StudyVisit> = {
      name: draft.name.trim(),
      label: draft.label.trim() || null,
      day: draft.day.trim() !== '' ? parseInt(draft.day, 10) : null,
      windowBefore: window.windowBefore,
      windowAfter: window.windowAfter,
      windowDays: window.windowDays,
      procedures: draft.procedures
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean),
    }
    if (updated.day !== null && isNaN(updated.day as number)) {
      setSaveError('El día debe ser un número entero.')
      return
    }
    setSaving(true)
    setSaveError(null)
    try {
      await onSave(index, updated)
      setEditing(false)
    } catch {
      setSaveError('Error al guardar. Intentá de nuevo.')
    } finally {
      setSaving(false)
    }
  }

  if (editing) {
    return (
      <tr className="align-top bg-alphi-teallit/20">
        <td className="px-4 py-3" colSpan={5}>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-alphi-muted">Nombre de visita</p>
              <input
                type="text"
                value={draft.name}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                disabled={saving}
                autoFocus
                className="w-full rounded-md border border-alphi-teal/40 bg-white px-3 py-1.5 text-sm text-alphi-navy focus:border-alphi-teal focus:outline-hidden"
                onKeyDown={(e) => { if (e.key === 'Escape') handleCancel() }}
              />
            </div>
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-alphi-muted">Etiqueta temporal</p>
              <input
                type="text"
                value={draft.label}
                onChange={(e) => setDraft((d) => ({ ...d, label: e.target.value }))}
                disabled={saving}
                placeholder="Ej: Semana 12"
                className="w-full rounded-md border border-alphi-border bg-white px-3 py-1.5 text-sm text-alphi-navy focus:border-alphi-teal focus:outline-hidden"
              />
            </div>
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-alphi-muted">Día nominal</p>
              <input
                type="number"
                value={draft.day}
                onChange={(e) => setDraft((d) => ({ ...d, day: e.target.value }))}
                disabled={saving}
                placeholder="Ej: 1, -28"
                className="w-full rounded-md border border-alphi-border bg-white px-3 py-1.5 font-mono text-sm text-alphi-navy focus:border-alphi-teal focus:outline-hidden"
              />
            </div>
            <VisitWindowFields
              before={draft.windowBefore}
              after={draft.windowAfter}
              disabled={saving}
              onChange={(next) => setDraft((d) => ({ ...d, windowBefore: next.before, windowAfter: next.after }))}
            />
            <div className="col-span-2">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-alphi-muted">
                Procedimientos <span className="font-normal normal-case">(separados por coma)</span>
              </p>
              <textarea
                value={draft.procedures}
                onChange={(e) => setDraft((d) => ({ ...d, procedures: e.target.value }))}
                rows={3}
                disabled={saving}
                placeholder="Signos vitales, Analítica de laboratorio, ECG"
                className="w-full rounded-md border border-alphi-border bg-white px-3 py-2 text-sm leading-relaxed text-alphi-navy focus:border-alphi-teal focus:outline-hidden resize-y"
              />
            </div>
          </div>
          {saveError && <p className="mt-2 text-xs text-alphi-rose">{saveError}</p>}
          <div className="mt-3 flex items-center gap-2">
            <button
              onClick={() => void handleSave()}
              disabled={saving || !draft.name.trim()}
              className="inline-flex items-center gap-1.5 rounded-md bg-alphi-navy px-3 py-1.5 text-xs font-semibold text-white hover:bg-alphi-navydim disabled:cursor-not-allowed disabled:opacity-50 transition-colors"
            >
              {saving ? 'Guardando…' : '✓ Guardar'}
            </button>
            <button
              onClick={handleCancel}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-md border border-alphi-border bg-white px-3 py-1.5 text-xs font-semibold text-alphi-muted hover:bg-alphi-slate disabled:opacity-50 transition-colors"
            >
              Cancelar
            </button>
            <span className="text-[10px] text-alphi-muted">Esc para cancelar</span>
          </div>
        </td>
      </tr>
    )
  }

  return (
    <tr
      className={['align-top transition-colors', hovered ? 'bg-alphi-slate/50' : ''].join(' ')}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <td className="px-4 py-3 align-top">
        <div className="flex items-start gap-2">
          <span className="font-semibold text-alphi-navy wrap-break-word">{visit.name}</span>
          {isDraft && (
            <button
              onClick={handleEditStart}
              className={[
                'shrink-0 inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold',
                'border border-alphi-border bg-white text-alphi-navy hover:bg-alphi-slate transition-colors',
                'whitespace-nowrap',
                hovered ? 'opacity-100' : 'opacity-0',
              ].join(' ')}
            >
              ✎ Editar
            </button>
          )}
        </div>
      </td>
      <td className="px-4 py-3 align-top text-alphi-muted wrap-break-word">{visit.label ?? <span className="text-alphi-border">—</span>}</td>
      <td className="px-4 py-3 align-top font-mono text-alphi-muted">
        {visit.day !== null && visit.day !== undefined ? visit.day : <span className="text-alphi-border">—</span>}
      </td>
      <td className="px-4 py-3 align-top font-mono text-alphi-muted">
        <VisitWindowText visit={visit} />
      </td>
      <td className="px-4 py-3 align-top">
        {visit.procedures.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {visit.procedures.map((p, j) => (
              <span key={j} className="inline-block rounded-sm bg-alphi-slate px-1.5 py-0.5 text-[11px] text-alphi-muted wrap-break-word">
                {p}
              </span>
            ))}
          </div>
        ) : (
          <span className="text-alphi-border">—</span>
        )}
      </td>
    </tr>
  )
}

function VisitsTable({
  visits,
  isDraft,
  onSaveVisit,
}: {
  visits: StudyVisit[]
  isDraft: boolean
  onSaveVisit: (index: number, updated: Partial<StudyVisit>) => Promise<void>
}) {
  if (visits.length === 0) {
    return (
      <div className="rounded-lg border border-alphi-border bg-alphi-slate px-4 py-6 text-center text-sm text-alphi-muted">
        Sin visitas extraídas.
      </div>
    )
  }

  return (
    <div className="max-h-[70vh] overflow-x-auto overflow-y-auto rounded-lg border border-alphi-border">
      <table className="w-full min-w-[720px] table-fixed text-sm">
        <colgroup>
          <col className="w-[22%]" />
          <col className="w-[14%]" />
          <col className="w-[10%]" />
          <col className="w-[12%]" />
          <col className="w-[42%]" />
        </colgroup>
        <thead className="sticky top-0 z-10">
          <tr className="border-b border-alphi-border bg-alphi-slate text-left">
            <th className="px-4 py-2.5 text-xs font-semibold text-alphi-muted uppercase tracking-wide">Visita</th>
            <th className="px-4 py-2.5 text-xs font-semibold text-alphi-muted uppercase tracking-wide">Etiqueta</th>
            <th className="px-4 py-2.5 text-xs font-semibold text-alphi-muted uppercase tracking-wide">Día</th>
            <th className="px-4 py-2.5 text-xs font-semibold text-alphi-muted uppercase tracking-wide">Ventana (días)</th>
            <th className="px-4 py-2.5 text-xs font-semibold text-alphi-muted uppercase tracking-wide">Procedimientos</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-alphi-border bg-white">
          {visits.map((v, i) => (
            <VisitRow
              key={i}
              visit={v}
              index={i}
              isDraft={isDraft}
              onSave={onSaveVisit}
            />
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Diff UI components
// ---------------------------------------------------------------------------

const DIFF_COLOR: Record<string, string> = {
  added:     'bg-emerald-50 border-l-4 border-alphi-sage',
  removed:   'bg-red-50 border-l-4 border-alphi-rose',
  modified:  'bg-amber-50 border-l-4 border-alphi-amber',
  unchanged: '',
}

const DIFF_BADGE: Record<string, { label: string; cls: string }> = {
  added:    { label: '+ Nuevo',    cls: 'bg-emerald-100 text-alphi-sage'  },
  removed:  { label: '− Eliminado', cls: 'bg-red-100 text-alphi-rose'    },
  modified: { label: '~ Modificado', cls: 'bg-amber-100 text-alphi-amber' },
  unchanged: { label: '', cls: '' },
}

function DiffBadge({ type }: { type: string }) {
  const { label, cls } = DIFF_BADGE[type] ?? { label: '', cls: '' }
  if (!label) return null
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${cls}`}>
      {label}
    </span>
  )
}

function CriteriaDiffSection({
  label,
  diffs,
}: {
  label: string
  diffs: CriterionDiff[]
}) {
  const changed = diffs.filter((d) => d.diffType !== 'unchanged')
  if (changed.length === 0) {
    return (
      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-alphi-navy">{label}</h3>
        <p className="text-xs text-alphi-muted italic">Sin cambios</p>
      </div>
    )
  }
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-alphi-navy">{label}</h3>
      <ol className="space-y-2">
        {diffs.filter((d) => d.diffType !== 'unchanged').map((d) => (
          <li key={d.key} className={`rounded-lg px-4 py-3 ${DIFF_COLOR[d.diffType]}`}>
            <div className="flex items-center gap-2 mb-1">
              <span className="font-mono text-[11px] font-bold text-alphi-muted">{d.key}</span>
              <DiffBadge type={d.diffType} />
            </div>
            {d.diffType === 'modified' && (
              <div className="space-y-1">
                <p className="text-xs line-through text-alphi-muted">{d.old?.text}</p>
                <p className="text-sm text-alphi-navy">{d.new?.text}</p>
              </div>
            )}
            {d.diffType === 'added' && (
              <p className="text-sm text-alphi-navy">{d.new?.text}</p>
            )}
            {d.diffType === 'removed' && (
              <p className="text-sm text-alphi-muted line-through">{d.old?.text}</p>
            )}
          </li>
        ))}
      </ol>
    </div>
  )
}

function EndpointsDiffSection({ diffs }: { diffs: EndpointDiff[] }) {
  const changed = diffs.filter((d) => d.diffType !== 'unchanged')
  if (changed.length === 0) {
    return (
      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-alphi-navy">Endpoints</h3>
        <p className="text-xs text-alphi-muted italic">Sin cambios</p>
      </div>
    )
  }
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-alphi-navy">Endpoints</h3>
      <div className="space-y-2">
        {changed.map((d) => (
          <div key={d.index} className={`rounded-lg px-4 py-3 ${DIFF_COLOR[d.diffType]}`}>
            <DiffBadge type={d.diffType} />
            {d.diffType === 'modified' && (
              <div className="mt-1 space-y-1">
                <p className="text-[10px] font-semibold text-alphi-muted uppercase tracking-wide">Objetivo</p>
                {d.old?.objective !== d.new?.objective && (
                  <>
                    <p className="text-xs line-through text-alphi-muted">{d.old?.objective}</p>
                    <p className="text-sm text-alphi-navy">{d.new?.objective}</p>
                  </>
                )}
                {d.old?.objective === d.new?.objective && (
                  <p className="text-sm text-alphi-navy">{d.new?.objective}</p>
                )}
                <p className="mt-2 text-[10px] font-semibold text-alphi-muted uppercase tracking-wide">Endpoint</p>
                {d.old?.endpoint !== d.new?.endpoint && (
                  <>
                    <p className="text-xs line-through text-alphi-muted">{d.old?.endpoint}</p>
                    <p className="text-sm text-alphi-navy">{d.new?.endpoint}</p>
                  </>
                )}
                {d.old?.endpoint === d.new?.endpoint && (
                  <p className="text-sm text-alphi-navy">{d.new?.endpoint}</p>
                )}
              </div>
            )}
            {d.diffType === 'added' && (
              <div className="mt-1 space-y-0.5">
                <p className="text-sm text-alphi-navy">{d.new?.objective}</p>
                <p className="text-xs text-alphi-muted">{d.new?.endpoint}</p>
              </div>
            )}
            {d.diffType === 'removed' && (
              <div className="mt-1 space-y-0.5 line-through">
                <p className="text-sm text-alphi-muted">{d.old?.objective}</p>
                <p className="text-xs text-alphi-muted">{d.old?.endpoint}</p>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

function VisitsDiffSection({ diffs }: { diffs: VisitDiff[] }) {
  const changed = diffs.filter((d) => d.diffType !== 'unchanged')
  if (changed.length === 0) {
    return (
      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-alphi-navy">Visitas / SoA</h3>
        <p className="text-xs text-alphi-muted italic">Sin cambios</p>
      </div>
    )
  }
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-alphi-navy">Visitas / SoA</h3>
      <div className="space-y-2">
        {changed.map((d) => (
          <div key={d.key} className={`rounded-lg px-4 py-3 ${DIFF_COLOR[d.diffType]}`}>
            <div className="flex items-center gap-2 mb-1">
              <span className="font-semibold text-sm text-alphi-navy">{d.key}</span>
              <DiffBadge type={d.diffType} />
            </div>
            {d.diffType === 'modified' && d.procedureDiffs.length > 0 && (
              <div className="mt-2">
                <p className="text-[10px] font-semibold text-alphi-muted uppercase tracking-wide mb-1">Procedimientos</p>
                <div className="flex flex-wrap gap-1">
                  {d.procedureDiffs.filter((p) => p.diffType !== 'unchanged').map((p, i) => (
                    <span
                      key={i}
                      className={[
                        'inline-block rounded-sm px-1.5 py-0.5 text-[11px]',
                        p.diffType === 'added'   ? 'bg-emerald-100 text-alphi-sage'  : '',
                        p.diffType === 'removed' ? 'bg-red-100 text-alphi-rose line-through' : '',
                      ].join(' ')}
                    >
                      {p.text}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

interface SpecVersionMeta {
  id: string
  version: number
  status: string
  createdAt: string
}

function SpecDiffPanel({
  studyId,
  currentSpecId,
  currentVersion,
}: {
  studyId: string
  currentSpecId: string
  currentVersion: number
}) {
  const [versions, setVersions]   = useState<SpecVersionMeta[]>([])
  const [loading, setLoading]     = useState(true)
  const [compareId, setCompareId] = useState<string>('')
  const [diff, setDiff]           = useState<SpecDiff | null>(null)
  const [diffLoading, setDiffLoading] = useState(false)
  const [diffError, setDiffError]     = useState<string | null>(null)

  useEffect(() => {
    void (async () => {
      try {
        const res  = await fetch(`/api/studies/${studyId}/specs`)
        if (!res.ok) return
        const data = await res.json() as { specs: SpecVersionMeta[] }
        const others = data.specs.filter((s) => s.id !== currentSpecId)
        setVersions(others)
        if (others[0]) setCompareId(others[0].id)
      } finally {
        setLoading(false)
      }
    })()
  }, [studyId, currentSpecId])

  async function runDiff() {
    if (!compareId) return
    setDiffLoading(true)
    setDiffError(null)
    setDiff(null)
    try {
      const res = await fetch(
        `/api/studies/${studyId}/specs/diff?v1=${compareId}&v2=${currentSpecId}`,
      )
      if (!res.ok) {
        const body = await res.json() as { error?: string }
        setDiffError(body.error ?? 'Error al comparar versiones.')
        return
      }
      const body = await res.json() as { diff: SpecDiff }
      setDiff(body.diff)
    } catch {
      setDiffError('Error de red al comparar versiones.')
    } finally {
      setDiffLoading(false)
    }
  }

  if (loading) {
    return <p className="text-sm text-alphi-muted">Cargando versiones…</p>
  }

  if (versions.length === 0) {
    return (
      <div className="rounded-lg border border-alphi-border bg-alphi-slate px-4 py-6 text-center text-sm text-alphi-muted">
        Esta es la única versión del spec — no hay versiones anteriores para comparar.
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Selector */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm text-alphi-muted">Comparar v{currentVersion} con:</span>
        <select
          value={compareId}
          onChange={(e) => { setCompareId(e.target.value); setDiff(null) }}
          className="rounded-md border border-alphi-border bg-white px-3 py-1.5 text-sm text-alphi-navy focus:border-alphi-teal focus:outline-hidden"
        >
          {versions.map((v) => (
            <option key={v.id} value={v.id}>
              v{v.version} — {v.status} —{' '}
              {new Date(v.createdAt).toLocaleDateString('es-AR', {
                day: '2-digit', month: 'short', year: 'numeric',
              })}
            </option>
          ))}
        </select>
        <button
          onClick={() => void runDiff()}
          disabled={diffLoading || !compareId}
          className="rounded-md bg-alphi-navy px-4 py-1.5 text-sm font-semibold text-white hover:bg-alphi-navydim disabled:opacity-50 transition-colors"
        >
          {diffLoading ? 'Comparando…' : 'Ver diff'}
        </button>
      </div>

      {diffError && (
        <p className="text-sm text-alphi-rose">{diffError}</p>
      )}

      {diff && (
        <div className="space-y-5">
          {/* Summary badges */}
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-alphi-border bg-alphi-slate px-4 py-3">
            {diff.hasChanges ? (
              <>
                {diff.summary.added > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-alphi-sage">
                    +{diff.summary.added} nuevo{diff.summary.added !== 1 ? 's' : ''}
                  </span>
                )}
                {diff.summary.removed > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-1 text-xs font-semibold text-alphi-rose">
                    −{diff.summary.removed} eliminado{diff.summary.removed !== 1 ? 's' : ''}
                  </span>
                )}
                {diff.summary.modified > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-alphi-amber">
                    ~{diff.summary.modified} modificado{diff.summary.modified !== 1 ? 's' : ''}
                  </span>
                )}
              </>
            ) : (
              <span className="text-sm text-alphi-muted">Sin diferencias — ambas versiones son idénticas.</span>
            )}
          </div>

          {/* Sections */}
          {diff.hasChanges && (
            <div className="space-y-6">
              <CriteriaDiffSection label="Criterios de inclusión" diffs={diff.inclusionCriteria} />
              <CriteriaDiffSection label="Criterios de exclusión" diffs={diff.exclusionCriteria} />
              <EndpointsDiffSection diffs={diff.endpoints} />
              <VisitsDiffSection diffs={diff.visits} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Amendment banner
// ---------------------------------------------------------------------------

/**
 * Detecta en background si el draft tiene cambios respecto al approved previo
 * y muestra un banner de enmienda con acceso rápido al diff.
 */
function AmendmentBanner({
  studyId,
  currentSpecId,
  previousApprovedSpecId,
  onViewDiff,
}: {
  studyId: string
  currentSpecId: string
  previousApprovedSpecId: string
  onViewDiff: () => void
}) {
  const [loading, setLoading]   = useState(true)
  const [summary, setSummary]   = useState<{ added: number; removed: number; modified: number } | null>(null)
  const [hasChanges, setHasChanges] = useState(false)

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch(
          `/api/studies/${studyId}/specs/diff?v1=${previousApprovedSpecId}&v2=${currentSpecId}`,
        )
        if (!res.ok) return
        const body = await res.json() as { diff: { hasChanges: boolean; summary: { added: number; removed: number; modified: number } } }
        setHasChanges(body.diff.hasChanges)
        setSummary(body.diff.summary)
      } catch {
        // Non-critical — swallow
      } finally {
        setLoading(false)
      }
    })()
  }, [studyId, currentSpecId, previousApprovedSpecId])

  if (loading) return null
  if (!hasChanges) return null

  const total = (summary?.added ?? 0) + (summary?.removed ?? 0) + (summary?.modified ?? 0)

  return (
    <div className="flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm">
      <span className="font-mono text-base leading-none text-amber-600">⚠</span>
      <div className="flex-1 min-w-0">
        <span className="font-semibold text-amber-800">Posible enmienda detectada</span>
        <span className="ml-1 text-amber-700">
          — {total} diferencia{total !== 1 ? 's' : ''} respecto al protocolo aprobado anterior
        </span>
        {summary && (
          <span className="ml-1.5 font-mono text-xs text-amber-600">
            (+{summary.added} −{summary.removed} ~{summary.modified})
          </span>
        )}
      </div>
      <button
        type="button"
        onClick={onViewDiff}
        className="shrink-0 rounded-md border border-amber-300 bg-white px-3 py-1 text-xs font-semibold text-amber-700 hover:bg-amber-100 transition-colors"
      >
        Ver diff →
      </button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

type Tab = 'eligibility' | 'endpoints' | 'visits' | 'diff'

export default function SpecReview({
  specId,
  studyId,
  version,
  status,
  extractionModel,
  createdAt,
  spec,
  annotatedInclusion,
  annotatedExclusion,
  previousApprovedSpecId,
}: SpecReviewProps) {
  const [activeTab, setActiveTab]     = useState<Tab>('eligibility')
  const [approving, setApproving]     = useState(false)
  const [approved, setApproved]       = useState(status === 'approved')
  const [approveError, setApproveError] = useState<string | null>(null)

  // Local mutable copies — updated optimistically on each criterion save
  const [localSpec, setLocalSpec]             = useState<StudySpec>(spec)
  const [localInclusion, setLocalInclusion]   = useState<AnnotatedCriterion[]>(annotatedInclusion)
  const [localExclusion, setLocalExclusion]   = useState<AnnotatedCriterion[]>(annotatedExclusion)

  /**
   * Re-computes SNOMED/LOINC annotations for a single criterion after it's been
   * edited. Calls GET /api/annotate and updates the local annotated list.
   * Fire-and-forget — annotation errors never block the save flow.
   */
  function reAnnotateCriterion(
    type: 'inclusion' | 'exclusion',
    index: number,
    newText: string,
  ) {
    void (async () => {
      try {
        const res = await fetch(`/api/annotate?text=${encodeURIComponent(newText)}`)
        if (!res.ok) return
        const { annotations } = await res.json() as { annotations: MedicalAnnotation[] }
        if (type === 'inclusion') {
          setLocalInclusion((prev) =>
            prev.map((c, i) => (i === index ? { ...c, annotations } : c)),
          )
        } else {
          setLocalExclusion((prev) =>
            prev.map((c, i) => (i === index ? { ...c, annotations } : c)),
          )
        }
      } catch {
        // Non-critical — silently swallow
      }
    })()
  }

  const currentStatus: 'draft' | 'approved' | 'superseded' = approved ? 'approved' : status
  const statusCfg = STATUS_CONFIG[currentStatus]
  const isDraft = currentStatus === 'draft'

  async function handleApprove() {
    setApproving(true)
    setApproveError(null)
    try {
      const url = `/api/studies/${studyId}/spec/${specId}/approve`
      let res = await fetch(url, { method: 'POST' })

      // ADR-3 §2.4: una spec con grupos parciales exige reconocerlos. El
      // servidor responde 409 con la lista; sólo se reenvía si la persona
      // confirma. El reconocimiento queda auditado en el servidor.
      if (res.status === 409) {
        const payload = (await res.json().catch(() => null)) as
          | { error?: string; groups?: string[] }
          | null
        if (payload?.error === 'spec_incomplete' && payload.groups?.length) {
          const groups = payload.groups.map(specGroupLabel).join(', ')
          const confirmed = window.confirm(
            `La extracción dejó grupos parciales (${groups}). ` +
              'Revisalos antes de aprobar. ¿Aprobás la spec reconociéndolos?',
          )
          if (!confirmed) return
          res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ acknowledgeGroups: payload.groups }),
          })
        }
      }

      // Antes un rechazo no decía nada: el botón volvía a su estado y la spec seguía en
      // borrador sin aviso (auditoría 19/11, H-21).
      if (res.ok) setApproved(true)
      else if (res.status !== 409) setApproveError(specApproveErrorText(res.status))
    } catch {
      setApproveError('No se pudo conectar con el servidor. Revisá tu conexión e intentá de nuevo.')
    } finally {
      setApproving(false)
    }
  }

  /** Persists a spec update to the DB via PATCH and updates local state. */
  async function patchSpec(updatedSpec: StudySpec) {
    const res = await fetch(`/api/studies/${studyId}/spec/${specId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ spec: updatedSpec }),
    })
    if (!res.ok) throw new Error('API error')
    return updatedSpec
  }

  /**
   * Persists a single criterion text edit to the DB, then updates local state
   * so the UI reflects the correction without a page reload.
   */
  const saveCriterion = useCallback(
    async (type: 'inclusion' | 'exclusion', index: number, newText: string) => {
      const updatedSpec: StudySpec = {
        ...localSpec,
        ...(type === 'inclusion'
          ? {
              inclusionCriteria: localSpec.inclusionCriteria.map((c, i) =>
                i === index ? { ...c, text: newText } : c,
              ),
            }
          : {
              exclusionCriteria: localSpec.exclusionCriteria.map((c, i) =>
                i === index ? { ...c, text: newText } : c,
              ),
            }),
      }

      await patchSpec(updatedSpec)

      // Optimistic update — reflects the change without refetch
      setLocalSpec(updatedSpec)
      if (type === 'inclusion') {
        setLocalInclusion((prev) =>
          prev.map((c, i) => (i === index ? { ...c, text: newText } : c)),
        )
      } else {
        setLocalExclusion((prev) =>
          prev.map((c, i) => (i === index ? { ...c, text: newText } : c)),
        )
      }

      // Re-compute SNOMED/LOINC chips for the edited criterion (fire-and-forget)
      reAnnotateCriterion(type, index, newText)
    },
    [localSpec, studyId, specId],
  )

  /** Persists an endpoint objective/endpoint text edit. */
  const saveEndpoint = useCallback(
    async (index: number, updated: Pick<StudyEndpoint, 'objective' | 'endpoint'>) => {
      const updatedSpec: StudySpec = {
        ...localSpec,
        endpoints: localSpec.endpoints.map((e, i) =>
          i === index ? { ...e, ...updated } : e,
        ),
      }
      await patchSpec(updatedSpec)
      setLocalSpec(updatedSpec)
    },
    [localSpec, studyId, specId],
  )

  /** Persists a visit field edit (name, label, day, windowBefore, windowAfter, procedures). */
  const saveVisit = useCallback(
    async (index: number, updated: Partial<StudyVisit>) => {
      const updatedSpec: StudySpec = {
        ...localSpec,
        visits: localSpec.visits.map((v, i) =>
          i === index ? { ...v, ...updated } : v,
        ),
      }
      await patchSpec(updatedSpec)
      setLocalSpec(updatedSpec)
    },
    [localSpec, studyId, specId],
  )

  const totalCriteria = localInclusion.length + localExclusion.length
  const totalCodes = new Set([
    ...localInclusion.flatMap((c) => c.annotations.map((a) => a.code)),
    ...localExclusion.flatMap((c) => c.annotations.map((a) => a.code)),
  ]).size

  const TABS: { key: Tab; label: string; count: number }[] = [
    { key: 'eligibility', label: 'Elegibilidad',  count: totalCriteria },
    { key: 'endpoints',   label: 'Endpoints',     count: localSpec.endpoints.length },
    { key: 'visits',      label: 'Visitas / SoA', count: localSpec.visits.length },
    { key: 'diff',        label: 'Comparar versiones', count: 0 },
  ]

  return (
    <div className="space-y-5">

      {/* ── Status banner ── */}
      <div className={`flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm ${statusCfg.bg} ${statusCfg.text}`}>
        <span className="font-mono text-base leading-none">{statusCfg.icon}</span>
        <span className="font-medium">{statusCfg.label}</span>
        {isDraft && (
          <span className="ml-1 text-amber-600">
            — Editá y corregí los criterios que necesiten ajuste, luego aprobá.
          </span>
        )}
      </div>

      {/* ── Amendment banner — shown when this draft supersedes an approved spec ── */}
      {isDraft && previousApprovedSpecId && (
        <AmendmentBanner
          studyId={studyId}
          currentSpecId={specId}
          previousApprovedSpecId={previousApprovedSpecId}
          onViewDiff={() => setActiveTab('diff')}
        />
      )}

      {/* ── Protocol header ── */}
      <div className="flex items-start justify-between gap-4 rounded-xl border border-alphi-border bg-white px-5 py-4 shadow-alphi-card">
        <div className="space-y-1.5">
          {spec.identification.protocolCode && (
            <p className="font-mono text-xs font-semibold tracking-widest text-alphi-teal uppercase">
              {spec.identification.protocolCode}
            </p>
          )}
          {spec.identification.title ? (
            <p className="text-base font-semibold text-alphi-navy leading-snug max-w-2xl">
              {spec.identification.title}
            </p>
          ) : (
            <p className="text-sm text-alphi-muted italic">Título no identificado</p>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-alphi-muted">
            {spec.identification.phase && (
              <span className="rounded-full border border-alphi-border px-2 py-0.5 font-semibold text-alphi-navy">
                Fase {spec.identification.phase}
              </span>
            )}
            <span>v{version}</span>
            <span>·</span>
            <span title="Modelo de extracción" className="font-mono">{extractionModel}</span>
            <span>·</span>
            <span>{new Date(createdAt).toLocaleDateString('es-AR', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
            {totalCodes > 0 && (
              <>
                <span>·</span>
                <span className="text-alphi-teal font-semibold">
                  {totalCodes} código{totalCodes !== 1 ? 's' : ''} SNOMED/LOINC
                </span>
              </>
            )}
          </div>
        </div>

        {/* Action buttons */}
        <div className="flex shrink-0 flex-col items-end gap-2">
          {/* Export buttons — always visible */}
          <div className="flex items-center gap-1.5">
            <a
              href={`/api/studies/${studyId}/spec/${specId}/export?format=docx`}
              download
              className="inline-flex items-center gap-1 rounded-md border border-alphi-border bg-white px-2.5 py-1.5 text-xs font-semibold text-alphi-navy hover:bg-alphi-slate transition-colors"
              title="Descargar como Word (.docx)"
            >
              ↓ Word
            </a>
            <a
              href={`/api/studies/${studyId}/spec/${specId}/export?format=pdf`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-md border border-alphi-border bg-white px-2.5 py-1.5 text-xs font-semibold text-alphi-navy hover:bg-alphi-slate transition-colors"
              title="Ver versión para imprimir / guardar como PDF"
            >
              🖨 PDF
            </a>
          </div>

          {/* Approve button — only shown in draft */}
          {isDraft && (
            <button
              onClick={handleApprove}
              disabled={approving}
              className={[
                'rounded-lg px-4 py-2 text-sm font-semibold transition-all duration-150',
                'bg-alphi-navy text-white hover:bg-alphi-navydim shadow-alphi-card',
                'disabled:opacity-50 disabled:cursor-not-allowed',
              ].join(' ')}
            >
              {approving ? 'Aprobando…' : '✓ Aprobar spec'}
            </button>
          )}
          {approveError && (
            <p role="alert" className="text-xs text-alphi-rose">
              {approveError}
            </p>
          )}
          {currentStatus === 'approved' && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-alphi-sage/30 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-alphi-sage">
              <span className="h-1.5 w-1.5 rounded-full bg-alphi-sage" />
              Aprobado
            </span>
          )}
        </div>
      </div>

      {/* ── Tab bar ── */}
      {/* Las 4 sub-pestañas (Elegibilidad/Endpoints/Visitas-SoA/Comparar
          versiones) no entraban en 375px y empujaban la página a 528px
          (mismo patrón que study-nav.tsx) — overflow-x-auto + shrink-0 para
          que scrolleen dentro de su propio contenedor. */}
      <div className="border-b border-alphi-border">
        <div className="flex gap-0 overflow-x-auto">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={[
                'flex shrink-0 items-center gap-2 whitespace-nowrap px-4 py-2.5 text-sm font-semibold',
                'border-b-2 -mb-px transition-all duration-150',
                activeTab === tab.key
                  ? 'border-alphi-teal text-alphi-teal'
                  : 'border-transparent text-alphi-muted hover:text-alphi-navy hover:border-alphi-border',
              ].join(' ')}
            >
              {tab.label}
              {tab.count > 0 && (
                <span className={[
                  'rounded-full px-1.5 py-0.5 text-xs font-bold',
                  activeTab === tab.key
                    ? 'bg-alphi-teal/10 text-alphi-teal'
                    : 'bg-alphi-slate text-alphi-muted',
                ].join(' ')}>
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* ── Tab content ── */}
      <div className="space-y-6">
        {activeTab === 'eligibility' && (
          <>
            {/* SNOMED summary bar */}
            {totalCodes > 0 && (
              <div className="flex items-center gap-2 rounded-lg border border-alphi-teal/20 bg-alphi-teallit/50 px-4 py-2.5">
                <span className="text-xs text-alphi-teal font-semibold">🔬 ALPHI detectó</span>
                <span className="text-xs text-alphi-teal">
                  {totalCodes} términos clínicos codificados (SNOMED-CT / LOINC) en los criterios.
                  Pasá el cursor sobre cada chip para ver el código y la fuente.
                </span>
              </div>
            )}

            <CriteriaSection
              items={localInclusion}
              label="Criterios de inclusión"
              icon="✅"
              studyId={studyId}
              borderColor="border-alphi-sage"
              isDraft={isDraft}
              onSaveCriterion={(index, newText) =>
                saveCriterion('inclusion', index, newText)
              }
            />
            <CriteriaSection
              items={localExclusion}
              label="Criterios de exclusión"
              icon="🚫"
              studyId={studyId}
              borderColor="border-alphi-rose"
              isDraft={isDraft}
              onSaveCriterion={(index, newText) =>
                saveCriterion('exclusion', index, newText)
              }
            />
          </>
        )}

        {activeTab === 'endpoints' && (
          <EndpointsTable
            endpoints={localSpec.endpoints}
            isDraft={isDraft}
            onSaveEndpoint={saveEndpoint}
          />
        )}

        {activeTab === 'visits' && (
          <VisitsTable
            visits={localSpec.visits}
            isDraft={isDraft}
            onSaveVisit={saveVisit}
          />
        )}

        {activeTab === 'diff' && (
          <SpecDiffPanel
            studyId={studyId}
            currentSpecId={specId}
            currentVersion={version}
          />
        )}
      </div>
    </div>
  )
}
