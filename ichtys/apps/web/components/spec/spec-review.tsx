'use client'

import { useState, useCallback, useEffect } from 'react'
import Link from 'next/link'
// 'use client': importar SOLO del módulo hoja de ingestion (study-spec.ts,
// depende de zod nada más). El barrel (pipeline.ts) arrastra parser.ts →
// pdf-parse → 'fs' y rompe el bundle del navegador.
import type { StudySpec, StudyEndpoint, StudyVisit, ProcedureRule } from '@ichtys/ingestion/study-spec'
import {
  MAX_SPEC_AGE_YEARS,
  MAX_SPEC_PROCEDURE_ARMS,
  MAX_SPEC_VISIT_LABEL_CHARS,
  procedureSexValues,
} from '@ichtys/ingestion/study-spec'
import type { MedicalAnnotation } from '@ichtys/rag/medical-annotator'
import type { AnnotatedCriterion } from '../../app/(app)/studies/[id]/spec/page'
import { conditionsToText, parseConditions } from '../../lib/visitas/procedure-conditions'
import {
  describeProcedureRule,
  emptyRuleFormDraft,
  parseProcedureRules,
  ruleDraftsFrom,
  type RuleFormDraft,
} from '../../lib/visitas/procedure-rule'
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
  high:   { dot: 'bg-alphi-success',  label: 'Alta',  ring: 'ring-alphi-success/40'  },
  medium: { dot: 'bg-alphi-warning', label: 'Media', ring: 'ring-alphi-warning/40' },
  low:    { dot: 'bg-alphi-danger',  label: 'Baja',  ring: 'ring-alphi-danger/40'  },
}

const ENDPOINT_CONFIG = {
  primary:     { bg: 'bg-alphi-accent',  text: 'text-alphi-onaccent',       label: 'Primario'     },
  secondary:   { bg: 'bg-alphi-accenttint', text: 'text-alphi-accent', label: 'Secundario'   },
  exploratory: { bg: 'bg-alphi-warningsoft',    text: 'text-alphi-warning', label: 'Exploratorio' },
}

const STATUS_CONFIG = {
  draft:      { bg: 'bg-alphi-warningsoft border-alphi-warning/40',  text: 'text-alphi-warning',  icon: '⚠', label: 'Borrador — Requiere revisión humana' },
  approved:   { bg: 'bg-alphi-successsoft border-alphi-success/40', text: 'text-alphi-success', icon: '✓', label: 'Aprobado' },
  superseded: { bg: 'bg-alphi-band border-alphi-line', text: 'text-alphi-inkmuted', icon: '↩', label: 'Reemplazado por versión más reciente' },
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
      className="flex items-center gap-1 text-xs text-alphi-inkmuted"
    >
      <span className={`inline-block h-1.5 w-1.5 rounded-full ${dot}`} />
      {label}
    </span>
  )
}

function SourcePagesBadge({ pages }: { pages: number[] }) {
  if (pages.length === 0) {
    return <span className="font-mono text-[10px] text-alphi-inkmuted tracking-tight">sin fuente</span>
  }
  return (
    <span className="font-mono text-[10px] text-alphi-inkmuted tracking-tight">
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
    ? 'bg-alphi-accenttint text-alphi-accent border-alphi-accent/40 hover:bg-alphi-accenttint'
    : 'bg-alphi-successsoft text-alphi-success border-alphi-success/40 hover:bg-alphi-successsoft'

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
          ? 'border-alphi-accent/50 bg-alphi-accenttint shadow-b-card'
          : hovered
            ? 'border-alphi-accent/40 bg-alphi-accenttint shadow-b-card'
            : 'border-alphi-line bg-white',
      ].join(' ')}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div className="flex gap-3 px-4 py-3">
        {/* Criterion number */}
        {/* Numeraciones compuestas ("3 [Participantes con T2D - bullet 1]") deben envolver dentro del badge, no desbordarlo. */}
        <span
          title={criterion.number}
          className="shrink-0 mt-0.5 inline-flex min-h-6 min-w-7 max-w-26 items-center justify-center whitespace-normal wrap-break-word rounded-sm bg-alphi-band px-1.5 py-0.5 text-center font-mono text-[11px] font-semibold leading-tight text-alphi-inkmuted"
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
                'w-full rounded-md border px-3 py-2 text-sm leading-relaxed text-alphi-ink',
                'border-alphi-accent/40 bg-white focus:border-alphi-accent focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus',
                'resize-y placeholder:text-alphi-inkmuted',
              ].join(' ')}
              autoFocus
              disabled={saving}
              onKeyDown={(e) => {
                if (e.key === 'Escape') handleCancel()
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void handleSave()
              }}
            />
          ) : (
            <p className="text-sm leading-relaxed text-alphi-ink wrap-break-word">{displayText}</p>
          )}

          {/* Error message */}
          {saveError && (
            <p className="text-xs text-alphi-danger">{saveError}</p>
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
                  'text-xs font-semibold text-alphi-onaccent bg-alphi-accent',
                  'hover:bg-alphi-accenthover transition-colors',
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
                  'text-xs font-semibold text-alphi-inkmuted border border-alphi-line',
                  'bg-white hover:bg-alphi-band transition-colors',
                  'disabled:opacity-50 disabled:cursor-not-allowed',
                ].join(' ')}
              >
                Cancelar
              </button>
              <span className="text-[10px] text-alphi-inkmuted">⌘↵ para guardar · Esc para cancelar</span>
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
                  'text-xs font-semibold text-alphi-ink border border-alphi-line',
                  'bg-white hover:bg-alphi-band transition-colors whitespace-nowrap',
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
                'text-xs font-semibold text-alphi-accent border border-alphi-accent/40',
                'bg-white hover:bg-alphi-accenttint transition-colors whitespace-nowrap',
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
      <div className="rounded-lg border border-alphi-line bg-alphi-band px-4 py-6 text-center text-sm text-alphi-inkmuted">
        Sin criterios extraídos para esta sección.
      </div>
    )
  }

  return (
    <div className="space-y-2">
      <div className={`flex items-center gap-2 border-l-2 pl-3 ${borderColor}`}>
        <span className="text-base leading-none">{icon}</span>
        <h3 className="text-sm font-bold text-alphi-ink">
          {label}
          <span className="ml-2 font-normal text-alphi-inkmuted">({items.length})</span>
        </h3>
        {isDraft && (
          <span className="ml-1 text-[10px] text-alphi-inkmuted">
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
        editing ? 'bg-alphi-accenttint' : hovered ? 'bg-alphi-band' : '',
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
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-alphi-inkmuted">Objetivo</p>
                <textarea
                  value={draftObjective}
                  onChange={(e) => setDraftObjective(e.target.value)}
                  rows={Math.max(2, Math.ceil(draftObjective.length / 80))}
                  disabled={saving}
                  autoFocus
                  className="w-full rounded-md border border-alphi-accent/40 bg-white px-3 py-2 text-sm leading-relaxed text-alphi-ink focus:border-alphi-accent focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus resize-y"
                  onKeyDown={(e) => { if (e.key === 'Escape') handleCancel() }}
                />
              </div>
              <div>
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-alphi-inkmuted">Criterio de valoración</p>
                <textarea
                  value={draftEndpoint}
                  onChange={(e) => setDraftEndpoint(e.target.value)}
                  rows={Math.max(2, Math.ceil(draftEndpoint.length / 80))}
                  disabled={saving}
                  className="w-full rounded-md border border-alphi-accent/40 bg-white px-3 py-2 text-sm leading-relaxed text-alphi-ink focus:border-alphi-accent focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus resize-y"
                  onKeyDown={(e) => { if (e.key === 'Escape') handleCancel() }}
                />
              </div>
              {saveError && <p className="text-xs text-alphi-danger">{saveError}</p>}
              <div className="flex items-center gap-2">
                <button
                  onClick={() => void handleSave()}
                  disabled={saving || !draftObjective.trim() || !draftEndpoint.trim()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-alphi-accent px-3 py-1.5 text-xs font-semibold text-alphi-onaccent hover:bg-alphi-accenthover disabled:cursor-not-allowed disabled:opacity-50 transition-colors"
                >
                  {saving ? 'Guardando…' : '✓ Guardar'}
                </button>
                <button
                  onClick={handleCancel}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-md border border-alphi-line bg-white px-3 py-1.5 text-xs font-semibold text-alphi-inkmuted hover:bg-alphi-band disabled:opacity-50 transition-colors"
                >
                  Cancelar
                </button>
                <span className="text-[10px] text-alphi-inkmuted">Esc para cancelar</span>
              </div>
            </div>
          </td>
        </>
      ) : (
        <>
          <td className="px-4 py-3 align-top text-alphi-ink leading-relaxed wrap-break-word">{endpoint.objective}</td>
          <td className="px-4 py-3 align-top text-alphi-inkmuted leading-relaxed wrap-break-word">{endpoint.endpoint}</td>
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
                'border border-alphi-line bg-white text-alphi-ink hover:bg-alphi-band transition-colors',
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
      <div className="rounded-lg border border-alphi-line bg-alphi-band px-4 py-6 text-center text-sm text-alphi-inkmuted">
        Sin endpoints extraídos.
      </div>
    )
  }

  return (
    <div className="max-h-[70vh] overflow-x-auto overflow-y-auto rounded-lg border border-alphi-line">
      <table className="w-full min-w-[720px] table-fixed text-sm">
        <colgroup>
          <col className="w-[12%]" />
          <col className="w-[32%]" />
          <col className="w-[38%]" />
          <col className="w-[18%]" />
        </colgroup>
        <thead className="sticky top-0 z-10">
          <tr className="border-b border-alphi-line bg-alphi-band text-left">
            <th className="px-4 py-2.5 text-xs font-semibold text-alphi-inkmuted uppercase tracking-wide">Tipo</th>
            <th className="px-4 py-2.5 text-xs font-semibold text-alphi-inkmuted uppercase tracking-wide">Objetivo</th>
            <th className="px-4 py-2.5 text-xs font-semibold text-alphi-inkmuted uppercase tracking-wide">Criterio de valoración</th>
            <th className="px-4 py-2.5 text-xs font-semibold text-alphi-inkmuted uppercase tracking-wide">Fuente</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-alphi-linesoft bg-white">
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

/** Opciones de edad de los desplegables de la regla (0 a MAX_SPEC_AGE_YEARS). */
const AGE_OPTIONS = Array.from({ length: MAX_SPEC_AGE_YEARS + 1 }, (_, i) => i)

const RULE_SELECT_CLASS =
  'w-full rounded-md border border-alphi-line bg-white px-2 py-1.5 text-xs text-alphi-ink focus:border-alphi-accent focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus'

/** La regla del formulario, en palabras (best effort: el guardado revalida). */
function describeDraftRule(r: RuleFormDraft): string {
  return describeProcedureRule({
    sex: r.sex.length > 0 ? (r.sex as ProcedureRule['sex']) : undefined,
    minAgeYears: r.minAgeYears !== '' ? Number(r.minAgeYears) : undefined,
    maxAgeYears: r.maxAgeYears !== '' ? Number(r.maxAgeYears) : undefined,
    arms: r.arms.length > 0 ? r.arms : undefined,
  })
}

type VisitDraft = {
  name: string
  label: string
  day: string
  windowBefore: string
  windowAfter: string
  procedures: string // CSV string; split on save
  conditions: string // «procedimiento = condición», una por línea
  rules: RuleFormDraft[] // reglas estructuradas, de desplegables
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
    conditions: conditionsToText(visit.procedureConditions),
    rules: ruleDraftsFrom(visit),
  }
}

function VisitRow({
  visit,
  index,
  isDraft,
  availableArms,
  onSave,
}: {
  visit: StudyVisit
  index: number
  isDraft: boolean
  /** Ramas declaradas en el spec: las únicas opciones del desplegable de rama. */
  availableArms: readonly string[]
  onSave: (index: number, updated: Partial<StudyVisit>) => Promise<void>
}) {
  const [hovered, setHovered]   = useState(false)
  const [editing, setEditing]   = useState(false)
  const [draft, setDraft]       = useState<VisitDraft>(() => visitDraftFrom(visit))
  const [saving, setSaving]     = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [newRule, setNewRule]   = useState<RuleFormDraft>(emptyRuleFormDraft)
  const [ruleError, setRuleError] = useState<string | null>(null)
  const rulesByProcedure = new Map((visit.procedureRules ?? []).map((e) => [e.procedure, e.rule]))

  function handleEditStart() {
    setDraft(visitDraftFrom(visit))
    setSaveError(null)
    setRuleError(null)
    setNewRule(emptyRuleFormDraft())
    setEditing(true)
  }

  function handleCancel() {
    setSaveError(null)
    setEditing(false)
  }

  /** Agrega la regla en armado al draft local (se persiste con Guardar). */
  function handleAddRule() {
    if (!newRule.procedure) {
      setRuleError('Elegí un procedimiento.')
      return
    }
    if (draft.rules.some((r) => r.procedure === newRule.procedure)) {
      setRuleError(`Ya hay una regla para «${newRule.procedure}».`)
      return
    }
    if (newRule.sex.length === 0 && newRule.arms.length === 0 && newRule.minAgeYears === '' && newRule.maxAgeYears === '') {
      setRuleError('La regla necesita al menos un campo: sexo, edad o rama.')
      return
    }
    setDraft((d) => ({ ...d, rules: [...d.rules, newRule] }))
    setNewRule(emptyRuleFormDraft())
    setRuleError(null)
  }

  function handleRemoveRule(procedure: string) {
    setDraft((d) => ({ ...d, rules: d.rules.filter((r) => r.procedure !== procedure) }))
  }

  async function handleSave() {
    if (!draft.name.trim()) return
    const window = visitWindowFromDraft(draft.windowBefore, draft.windowAfter)
    if (!window.ok) {
      setSaveError(window.error)
      return
    }
    const procedures = draft.procedures
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
    const parsedConditions = parseConditions(draft.conditions, procedures)
    if (!parsedConditions.ok) {
      setSaveError(parsedConditions.error)
      return
    }
    const parsedRules = parseProcedureRules(draft.rules, procedures, availableArms)
    if (!parsedRules.ok) {
      setSaveError(parsedRules.error)
      return
    }
    const updated: Partial<StudyVisit> = {
      procedureConditions: parsedConditions.conditions.length > 0 ? parsedConditions.conditions : undefined,
      procedureRules: parsedRules.procedureRules.length > 0 ? parsedRules.procedureRules : undefined,
      name: draft.name.trim(),
      label: draft.label.trim() || null,
      day: draft.day.trim() !== '' ? parseInt(draft.day, 10) : null,
      windowBefore: window.windowBefore,
      windowAfter: window.windowAfter,
      windowDays: window.windowDays,
      procedures,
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
      <tr className="align-top bg-alphi-accenttint">
        <td className="px-4 py-3" colSpan={5}>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-alphi-inkmuted">Nombre de visita</p>
              <input
                type="text"
                value={draft.name}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                disabled={saving}
                autoFocus
                className="w-full rounded-md border border-alphi-accent/40 bg-white px-3 py-1.5 text-sm text-alphi-ink focus:border-alphi-accent focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus"
                onKeyDown={(e) => { if (e.key === 'Escape') handleCancel() }}
              />
            </div>
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-alphi-inkmuted">Etiqueta temporal</p>
              <input
                type="text"
                value={draft.label}
                onChange={(e) => setDraft((d) => ({ ...d, label: e.target.value }))}
                disabled={saving}
                placeholder="Ej: Semana 12"
                className="w-full rounded-md border border-alphi-line bg-white px-3 py-1.5 text-sm text-alphi-ink focus:border-alphi-accent focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus"
              />
            </div>
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-alphi-inkmuted">Día nominal</p>
              <input
                type="number"
                value={draft.day}
                onChange={(e) => setDraft((d) => ({ ...d, day: e.target.value }))}
                disabled={saving}
                placeholder="Ej: 1, -28"
                className="w-full rounded-md border border-alphi-line bg-white px-3 py-1.5 font-mono text-sm text-alphi-ink focus:border-alphi-accent focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus"
              />
            </div>
            <VisitWindowFields
              before={draft.windowBefore}
              after={draft.windowAfter}
              disabled={saving}
              onChange={(next) => setDraft((d) => ({ ...d, windowBefore: next.before, windowAfter: next.after }))}
            />
            <div className="col-span-2">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-alphi-inkmuted">
                Procedimientos <span className="font-normal normal-case">(separados por coma)</span>
              </p>
              <textarea
                value={draft.procedures}
                onChange={(e) => setDraft((d) => ({ ...d, procedures: e.target.value }))}
                rows={3}
                disabled={saving}
                placeholder="Signos vitales, Analítica de laboratorio, ECG"
                className="w-full rounded-md border border-alphi-line bg-white px-3 py-2 text-sm leading-relaxed text-alphi-ink focus:border-alphi-accent focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus resize-y"
              />
            </div>
            <div className="col-span-2">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-alphi-inkmuted">
                Condiciones <span className="font-normal normal-case">(opcional, una por línea: procedimiento = condición)</span>
              </p>
              <textarea
                value={draft.conditions}
                onChange={(e) => setDraft((d) => ({ ...d, conditions: e.target.value }))}
                rows={2}
                disabled={saving}
                placeholder="Test de embarazo = solo mujeres en edad fértil"
                className="w-full rounded-md border border-alphi-line bg-white px-3 py-2 text-sm leading-relaxed text-alphi-ink focus:border-alphi-accent focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus resize-y"
              />
            </div>
            <div className="col-span-2">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-alphi-inkmuted">
                Regla estructurada <span className="font-normal normal-case">(opcional — filtra por sexo, edad y rama; un dato sin cargar queda «a revisar», nunca se esconde)</span>
              </p>
              {draft.rules.length > 0 && (
                <div className="mb-2 space-y-1">
                  {draft.rules.map((r) => (
                    <div
                      key={r.procedure}
                      className="flex items-center gap-2 rounded-md border border-alphi-line bg-white px-2 py-1 text-xs"
                    >
                      <span className="font-semibold text-alphi-ink">{r.procedure}</span>
                      <span className="min-w-0 flex-1 text-alphi-inkmuted">{describeDraftRule(r)}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveRule(r.procedure)}
                        disabled={saving}
                        title="Quitar regla"
                        className="shrink-0 rounded-sm px-1.5 py-0.5 text-alphi-inkmuted hover:bg-alphi-band hover:text-alphi-danger disabled:opacity-50"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
                <select
                  value={newRule.procedure}
                  onChange={(e) => setNewRule((r) => ({ ...r, procedure: e.target.value }))}
                  disabled={saving}
                  className={RULE_SELECT_CLASS}
                >
                  <option value="">Procedimiento…</option>
                  {visit.procedures.map((p) => (
                    <option key={p} value={p} disabled={draft.rules.some((r) => r.procedure === p)}>
                      {p}
                    </option>
                  ))}
                </select>
                <select
                  multiple
                  size={3}
                  value={newRule.sex}
                  onChange={(e) =>
                    setNewRule((r) => ({ ...r, sex: Array.from(e.target.selectedOptions, (o) => o.value) }))
                  }
                  disabled={saving}
                  title="Sexos a los que corresponde (ninguno seleccionado = cualquier sexo)"
                  className={RULE_SELECT_CLASS}
                >
                  {procedureSexValues.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <select
                  value={newRule.minAgeYears}
                  onChange={(e) => setNewRule((r) => ({ ...r, minAgeYears: e.target.value }))}
                  disabled={saving}
                  title="Edad mínima en años a la fecha de la visita"
                  className={RULE_SELECT_CLASS}
                >
                  <option value="">Edad mín.</option>
                  {AGE_OPTIONS.map((a) => (
                    <option key={a} value={String(a)}>
                      ≥ {a} años
                    </option>
                  ))}
                </select>
                <select
                  value={newRule.maxAgeYears}
                  onChange={(e) => setNewRule((r) => ({ ...r, maxAgeYears: e.target.value }))}
                  disabled={saving}
                  title="Edad máxima en años a la fecha de la visita"
                  className={RULE_SELECT_CLASS}
                >
                  <option value="">Edad máx.</option>
                  {AGE_OPTIONS.map((a) => (
                    <option key={a} value={String(a)}>
                      ≤ {a} años
                    </option>
                  ))}
                </select>
                <select
                  multiple
                  size={3}
                  value={newRule.arms}
                  onChange={(e) =>
                    setNewRule((r) => ({ ...r, arms: Array.from(e.target.selectedOptions, (o) => o.value) }))
                  }
                  disabled={saving || availableArms.length === 0}
                  title={
                    availableArms.length === 0
                      ? 'Declará primero las ramas del protocolo arriba de la tabla'
                      : 'Ramas a las que corresponde (ninguna seleccionada = cualquier rama)'
                  }
                  className={RULE_SELECT_CLASS}
                >
                  {availableArms.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </div>
              {ruleError && <p className="mt-1 text-xs text-alphi-danger">{ruleError}</p>}
              <button
                type="button"
                onClick={handleAddRule}
                disabled={saving || visit.procedures.length === 0}
                className="mt-1.5 inline-flex items-center gap-1 rounded-md border border-alphi-line bg-white px-2.5 py-1 text-xs font-semibold text-alphi-inkmuted hover:bg-alphi-band disabled:cursor-not-allowed disabled:opacity-50 transition-colors"
              >
                + Agregar regla
              </button>
            </div>
          </div>
          {saveError && <p className="mt-2 text-xs text-alphi-danger">{saveError}</p>}
          <div className="mt-3 flex items-center gap-2">
            <button
              onClick={() => void handleSave()}
              disabled={saving || !draft.name.trim()}
              className="inline-flex items-center gap-1.5 rounded-md bg-alphi-accent px-3 py-1.5 text-xs font-semibold text-alphi-onaccent hover:bg-alphi-accenthover disabled:cursor-not-allowed disabled:opacity-50 transition-colors"
            >
              {saving ? 'Guardando…' : '✓ Guardar'}
            </button>
            <button
              onClick={handleCancel}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-md border border-alphi-line bg-white px-3 py-1.5 text-xs font-semibold text-alphi-inkmuted hover:bg-alphi-band disabled:opacity-50 transition-colors"
            >
              Cancelar
            </button>
            <span className="text-[10px] text-alphi-inkmuted">Esc para cancelar</span>
          </div>
        </td>
      </tr>
    )
  }

  return (
    <tr
      className={['align-top transition-colors', hovered ? 'bg-alphi-band' : ''].join(' ')}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <td className="px-4 py-3 align-top">
        <div className="flex items-start gap-2">
          <span className="font-semibold text-alphi-ink wrap-break-word">{visit.name}</span>
          {isDraft && (
            <button
              onClick={handleEditStart}
              className={[
                'shrink-0 inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold',
                'border border-alphi-line bg-white text-alphi-ink hover:bg-alphi-band transition-colors',
                'whitespace-nowrap',
                hovered ? 'opacity-100' : 'opacity-0',
              ].join(' ')}
            >
              ✎ Editar
            </button>
          )}
        </div>
      </td>
      <td className="px-4 py-3 align-top text-alphi-inkmuted wrap-break-word">{visit.label ?? <span className="text-alphi-inkmuted">—</span>}</td>
      <td className="px-4 py-3 align-top font-mono text-alphi-inkmuted">
        {visit.day !== null && visit.day !== undefined ? visit.day : <span className="text-alphi-inkmuted">—</span>}
      </td>
      <td className="px-4 py-3 align-top font-mono text-alphi-inkmuted">
        <VisitWindowText visit={visit} />
      </td>
      <td className="px-4 py-3 align-top">
        {visit.procedures.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {visit.procedures.map((p, j) => {
              const rule = rulesByProcedure.get(p)
              return (
                <span
                  key={j}
                  title={rule ? `Regla: ${describeProcedureRule(rule)}` : undefined}
                  className={[
                    'inline-block rounded-sm px-1.5 py-0.5 text-[11px] wrap-break-word',
                    rule ? 'border border-alphi-accent/40 bg-alphi-accenttint text-alphi-accent' : 'bg-alphi-band text-alphi-inkmuted',
                  ].join(' ')}
                >
                  {p}
                  {rule ? ' ⚖' : ''}
                </span>
              )
            })}
          </div>
        ) : (
          <span className="text-alphi-inkmuted">—</span>
        )}
      </td>
    </tr>
  )
}

/**
 * Ramas de procedimientos declaradas en el protocolo (lista cerrada, D-P3).
 * La declaración es transcripción del protocolo por la persona que revisa
 * (como corregir el nombre de una visita); las REGLAS y los datos del sujeto
 * solo eligen de esta lista, sin texto libre.
 */
function ArmsEditor({
  arms,
  isDraft,
  onSaveArms,
}: {
  arms: readonly string[]
  isDraft: boolean
  onSaveArms: (arms: string[] | undefined) => Promise<void>
}) {
  const [value, setValue] = useState('')
  const [busy, setBusy]     = useState(false)
  const [error, setError]   = useState<string | null>(null)

  async function add() {
    const label = value.trim()
    if (!label) return
    if (label.length > MAX_SPEC_VISIT_LABEL_CHARS) {
      setError(`Hasta ${MAX_SPEC_VISIT_LABEL_CHARS} caracteres.`)
      return
    }
    if (arms.some((a) => a.toLowerCase() === label.toLowerCase())) {
      setError('Esa rama ya está declarada.')
      return
    }
    if (arms.length >= MAX_SPEC_PROCEDURE_ARMS) {
      setError(`Hasta ${MAX_SPEC_PROCEDURE_ARMS} ramas por protocolo.`)
      return
    }
    setBusy(true)
    setError(null)
    try {
      await onSaveArms([...arms, label])
      setValue('')
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Error al guardar. Intentá de nuevo.')
    } finally {
      setBusy(false)
    }
  }

  async function remove(arm: string) {
    setBusy(true)
    setError(null)
    try {
      await onSaveArms(arms.length > 1 ? arms.filter((a) => a !== arm) : undefined)
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Error al guardar. Intentá de nuevo.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-lg border border-alphi-line bg-white px-4 py-3">
      <p className="mb-1 text-xs font-semibold text-alphi-ink">Ramas de procedimientos</p>
      <p className="mb-2 text-[11px] leading-relaxed text-alphi-inkmuted">
        Lista cerrada del protocolo: solo ramas que cambian qué procedimientos se hacen — nunca la
        asignación de tratamiento de un estudio ciego. De aquí salen las opciones de las reglas por
        procedimiento.
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        {arms.length === 0 && (
          <span className="text-[11px] text-alphi-inkmuted">
            Sin ramas declaradas{isDraft ? ' — declaralas si el protocolo las define.' : '.'}
          </span>
        )}
        {arms.map((a) => (
          <span
            key={a}
            className="inline-flex items-center gap-1 rounded-sm border border-alphi-line bg-alphi-band px-1.5 py-0.5 text-[11px] text-alphi-ink"
          >
            {a}
            {isDraft && (
              <button
                type="button"
                onClick={() => void remove(a)}
                disabled={busy}
                title="Quitar rama"
                className="rounded-sm px-0.5 text-alphi-inkmuted hover:text-alphi-danger disabled:opacity-50"
              >
                ✕
              </button>
            )}
          </span>
        ))}
      </div>
      {isDraft && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void add()
              }
            }}
            disabled={busy}
            maxLength={MAX_SPEC_VISIT_LABEL_CHARS}
            placeholder="Rama del protocolo (ej. con farmacocinética)"
            className="w-full max-w-xs rounded-md border border-alphi-line bg-white px-2.5 py-1 text-xs text-alphi-ink focus:border-alphi-accent focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus"
          />
          <button
            type="button"
            onClick={() => void add()}
            disabled={busy || !value.trim()}
            className="inline-flex items-center gap-1 rounded-md border border-alphi-line bg-white px-2.5 py-1 text-xs font-semibold text-alphi-inkmuted hover:bg-alphi-band disabled:cursor-not-allowed disabled:opacity-50 transition-colors"
          >
            {busy ? 'Guardando…' : '+ Agregar'}
          </button>
        </div>
      )}
      {error && <p className="mt-1 text-xs text-alphi-danger">{error}</p>}
    </div>
  )
}

function VisitsTable({
  visits,
  arms,
  isDraft,
  onSaveVisit,
  onSaveArms,
}: {
  visits: StudyVisit[]
  /** Ramas declaradas en el spec (spec.arms). */
  arms: readonly string[]
  isDraft: boolean
  onSaveVisit: (index: number, updated: Partial<StudyVisit>) => Promise<void>
  onSaveArms: (arms: string[] | undefined) => Promise<void>
}) {
  if (visits.length === 0) {
    return (
      <div className="rounded-lg border border-alphi-line bg-alphi-band px-4 py-6 text-center text-sm text-alphi-inkmuted">
        Sin visitas extraídas.
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {(arms.length > 0 || isDraft) && (
        <ArmsEditor arms={arms} isDraft={isDraft} onSaveArms={onSaveArms} />
      )}
      <div className="max-h-[70vh] overflow-x-auto overflow-y-auto rounded-lg border border-alphi-line">
        <table className="w-full min-w-[720px] table-fixed text-sm">
          <colgroup>
            <col className="w-[22%]" />
            <col className="w-[14%]" />
            <col className="w-[10%]" />
            <col className="w-[12%]" />
            <col className="w-[42%]" />
          </colgroup>
          <thead className="sticky top-0 z-10">
            <tr className="border-b border-alphi-line bg-alphi-band text-left">
              <th className="px-4 py-2.5 text-xs font-semibold text-alphi-inkmuted uppercase tracking-wide">Visita</th>
              <th className="px-4 py-2.5 text-xs font-semibold text-alphi-inkmuted uppercase tracking-wide">Etiqueta</th>
              <th className="px-4 py-2.5 text-xs font-semibold text-alphi-inkmuted uppercase tracking-wide">Día</th>
              <th className="px-4 py-2.5 text-xs font-semibold text-alphi-inkmuted uppercase tracking-wide">Ventana (días)</th>
              <th className="px-4 py-2.5 text-xs font-semibold text-alphi-inkmuted uppercase tracking-wide">Procedimientos</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-alphi-linesoft bg-white">
            {visits.map((v, i) => (
              <VisitRow
                key={i}
                visit={v}
                index={i}
                isDraft={isDraft}
                availableArms={arms}
                onSave={onSaveVisit}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Diff UI components
// ---------------------------------------------------------------------------

const DIFF_COLOR: Record<string, string> = {
  added:     'bg-alphi-successsoft border-l-4 border-alphi-success',
  removed:   'bg-alphi-dangersoft border-l-4 border-alphi-danger',
  modified:  'bg-alphi-warningsoft border-l-4 border-alphi-warning',
  unchanged: '',
}

const DIFF_BADGE: Record<string, { label: string; cls: string }> = {
  added:    { label: '+ Nuevo',    cls: 'bg-alphi-successsoft text-alphi-success'  },
  removed:  { label: '− Eliminado', cls: 'bg-alphi-dangersoft text-alphi-danger'    },
  modified: { label: '~ Modificado', cls: 'bg-alphi-warningsoft text-alphi-warning' },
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
        <h3 className="text-sm font-semibold text-alphi-ink">{label}</h3>
        <p className="text-xs text-alphi-inkmuted italic">Sin cambios</p>
      </div>
    )
  }
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-alphi-ink">{label}</h3>
      <ol className="space-y-2">
        {diffs.filter((d) => d.diffType !== 'unchanged').map((d) => (
          <li key={d.key} className={`rounded-lg px-4 py-3 ${DIFF_COLOR[d.diffType]}`}>
            <div className="flex items-center gap-2 mb-1">
              <span className="font-mono text-[11px] font-bold text-alphi-inkmuted">{d.key}</span>
              <DiffBadge type={d.diffType} />
            </div>
            {d.diffType === 'modified' && (
              <div className="space-y-1">
                <p className="text-xs line-through text-alphi-inkmuted">{d.old?.text}</p>
                <p className="text-sm text-alphi-ink">{d.new?.text}</p>
              </div>
            )}
            {d.diffType === 'added' && (
              <p className="text-sm text-alphi-ink">{d.new?.text}</p>
            )}
            {d.diffType === 'removed' && (
              <p className="text-sm text-alphi-inkmuted line-through">{d.old?.text}</p>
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
        <h3 className="text-sm font-semibold text-alphi-ink">Endpoints</h3>
        <p className="text-xs text-alphi-inkmuted italic">Sin cambios</p>
      </div>
    )
  }
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-alphi-ink">Endpoints</h3>
      <div className="space-y-2">
        {changed.map((d) => (
          <div key={d.index} className={`rounded-lg px-4 py-3 ${DIFF_COLOR[d.diffType]}`}>
            <DiffBadge type={d.diffType} />
            {d.diffType === 'modified' && (
              <div className="mt-1 space-y-1">
                <p className="text-[10px] font-semibold text-alphi-inkmuted uppercase tracking-wide">Objetivo</p>
                {d.old?.objective !== d.new?.objective && (
                  <>
                    <p className="text-xs line-through text-alphi-inkmuted">{d.old?.objective}</p>
                    <p className="text-sm text-alphi-ink">{d.new?.objective}</p>
                  </>
                )}
                {d.old?.objective === d.new?.objective && (
                  <p className="text-sm text-alphi-ink">{d.new?.objective}</p>
                )}
                <p className="mt-2 text-[10px] font-semibold text-alphi-inkmuted uppercase tracking-wide">Endpoint</p>
                {d.old?.endpoint !== d.new?.endpoint && (
                  <>
                    <p className="text-xs line-through text-alphi-inkmuted">{d.old?.endpoint}</p>
                    <p className="text-sm text-alphi-ink">{d.new?.endpoint}</p>
                  </>
                )}
                {d.old?.endpoint === d.new?.endpoint && (
                  <p className="text-sm text-alphi-ink">{d.new?.endpoint}</p>
                )}
              </div>
            )}
            {d.diffType === 'added' && (
              <div className="mt-1 space-y-0.5">
                <p className="text-sm text-alphi-ink">{d.new?.objective}</p>
                <p className="text-xs text-alphi-inkmuted">{d.new?.endpoint}</p>
              </div>
            )}
            {d.diffType === 'removed' && (
              <div className="mt-1 space-y-0.5 line-through">
                <p className="text-sm text-alphi-inkmuted">{d.old?.objective}</p>
                <p className="text-xs text-alphi-inkmuted">{d.old?.endpoint}</p>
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
        <h3 className="text-sm font-semibold text-alphi-ink">Visitas / SoA</h3>
        <p className="text-xs text-alphi-inkmuted italic">Sin cambios</p>
      </div>
    )
  }
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-alphi-ink">Visitas / SoA</h3>
      <div className="space-y-2">
        {changed.map((d) => (
          <div key={d.key} className={`rounded-lg px-4 py-3 ${DIFF_COLOR[d.diffType]}`}>
            <div className="flex items-center gap-2 mb-1">
              <span className="font-semibold text-sm text-alphi-ink">{d.key}</span>
              <DiffBadge type={d.diffType} />
            </div>
            {d.diffType === 'modified' && d.procedureDiffs.length > 0 && (
              <div className="mt-2">
                <p className="text-[10px] font-semibold text-alphi-inkmuted uppercase tracking-wide mb-1">Procedimientos</p>
                <div className="flex flex-wrap gap-1">
                  {d.procedureDiffs.filter((p) => p.diffType !== 'unchanged').map((p, i) => (
                    <span
                      key={i}
                      className={[
                        'inline-block rounded-sm px-1.5 py-0.5 text-[11px]',
                        p.diffType === 'added'   ? 'bg-alphi-successsoft text-alphi-success'  : '',
                        p.diffType === 'removed' ? 'bg-alphi-dangersoft text-alphi-danger line-through' : '',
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
    return <p className="text-sm text-alphi-inkmuted">Cargando versiones…</p>
  }

  if (versions.length === 0) {
    return (
      <div className="rounded-lg border border-alphi-line bg-alphi-band px-4 py-6 text-center text-sm text-alphi-inkmuted">
        Esta es la única versión del spec — no hay versiones anteriores para comparar.
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Selector */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm text-alphi-inkmuted">Comparar v{currentVersion} con:</span>
        <select
          value={compareId}
          onChange={(e) => { setCompareId(e.target.value); setDiff(null) }}
          className="rounded-md border border-alphi-line bg-white px-3 py-1.5 text-sm text-alphi-ink focus:border-alphi-accent focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus"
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
          className="rounded-md bg-alphi-accent px-4 py-1.5 text-sm font-semibold text-alphi-onaccent hover:bg-alphi-accenthover disabled:opacity-50 transition-colors"
        >
          {diffLoading ? 'Comparando…' : 'Ver diff'}
        </button>
      </div>

      {diffError && (
        <p className="text-sm text-alphi-danger">{diffError}</p>
      )}

      {diff && (
        <div className="space-y-5">
          {/* Summary badges */}
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-alphi-line bg-alphi-band px-4 py-3">
            {diff.hasChanges ? (
              <>
                {diff.summary.added > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-alphi-successsoft px-2.5 py-1 text-xs font-semibold text-alphi-success">
                    +{diff.summary.added} nuevo{diff.summary.added !== 1 ? 's' : ''}
                  </span>
                )}
                {diff.summary.removed > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-alphi-dangersoft px-2.5 py-1 text-xs font-semibold text-alphi-danger">
                    −{diff.summary.removed} eliminado{diff.summary.removed !== 1 ? 's' : ''}
                  </span>
                )}
                {diff.summary.modified > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-alphi-warningsoft px-2.5 py-1 text-xs font-semibold text-alphi-warning">
                    ~{diff.summary.modified} modificado{diff.summary.modified !== 1 ? 's' : ''}
                  </span>
                )}
              </>
            ) : (
              <span className="text-sm text-alphi-inkmuted">Sin diferencias — ambas versiones son idénticas.</span>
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
    <div className="flex items-center gap-3 rounded-lg border border-alphi-warning/40 bg-alphi-warningsoft px-4 py-2.5 text-sm">
      <span className="font-mono text-base leading-none text-alphi-warning">⚠</span>
      <div className="flex-1 min-w-0">
        <span className="font-semibold text-alphi-warning">Posible enmienda detectada</span>
        <span className="ml-1 text-alphi-warning">
          — {total} diferencia{total !== 1 ? 's' : ''} respecto al protocolo aprobado anterior
        </span>
        {summary && (
          <span className="ml-1.5 font-mono text-xs text-alphi-warning">
            (+{summary.added} −{summary.removed} ~{summary.modified})
          </span>
        )}
      </div>
      <button
        type="button"
        onClick={onViewDiff}
        className="shrink-0 rounded-md border border-alphi-warning/40 bg-white px-3 py-1 text-xs font-semibold text-alphi-warning hover:bg-alphi-warningsoft transition-colors"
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

  /**
   * Persists the declared procedure arms. Quitar una rama que reglas usan
   * dejaría el spec inválido (el schema lo rechaza en el servidor): se exige
   * limpiar esas reglas primero, con el mensaje que las nombra.
   */
  const saveArms = useCallback(
    async (arms: string[] | undefined) => {
      if (arms !== undefined) {
        const removed = (localSpec.arms ?? []).filter((a) => !arms.includes(a))
        for (const arm of removed) {
          const usedBy = localSpec.visits.flatMap((v) =>
            (v.procedureRules ?? [])
              .filter((e) => (e.rule.arms ?? []).includes(arm))
              .map((e) => `${v.name} · ${e.procedure}`),
          )
          if (usedBy.length > 0) {
            throw new Error(
              `La rama «${arm}» la usan reglas de: ${usedBy.join(', ')}. Quitá esas reglas primero.`,
            )
          }
        }
      }
      const updatedSpec: StudySpec = {
        ...localSpec,
        arms: arms !== undefined && arms.length > 0 ? arms : undefined,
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
          <span className="ml-1 text-alphi-warning">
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
      <div className="b-card flex items-start justify-between gap-4 px-5 py-4">
        <div className="space-y-1.5">
          {spec.identification.protocolCode && (
            <p className="font-mono text-xs font-semibold tracking-widest text-alphi-accent uppercase">
              {spec.identification.protocolCode}
            </p>
          )}
          {spec.identification.title ? (
            <p className="text-base font-semibold text-alphi-ink leading-snug max-w-2xl">
              {spec.identification.title}
            </p>
          ) : (
            <p className="text-sm text-alphi-inkmuted italic">Título no identificado</p>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-alphi-inkmuted">
            {spec.identification.phase && (
              <span className="rounded-full border border-alphi-line px-2 py-0.5 font-semibold text-alphi-ink">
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
                <span className="text-alphi-accent font-semibold">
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
              className="inline-flex items-center gap-1 rounded-md border border-alphi-line bg-white px-2.5 py-1.5 text-xs font-semibold text-alphi-ink hover:bg-alphi-band transition-colors"
              title="Descargar como Word (.docx)"
            >
              ↓ Word
            </a>
            <a
              href={`/api/studies/${studyId}/spec/${specId}/export?format=pdf`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-md border border-alphi-line bg-white px-2.5 py-1.5 text-xs font-semibold text-alphi-ink hover:bg-alphi-band transition-colors"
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
                'bg-alphi-accent text-alphi-onaccent hover:bg-alphi-accenthover shadow-b-card',
                'disabled:opacity-50 disabled:cursor-not-allowed',
              ].join(' ')}
            >
              {approving ? 'Aprobando…' : '✓ Aprobar spec'}
            </button>
          )}
          {approveError && (
            <p role="alert" className="text-xs text-alphi-danger">
              {approveError}
            </p>
          )}
          {currentStatus === 'approved' && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-alphi-success/40 bg-alphi-successsoft px-3 py-1.5 text-xs font-semibold text-alphi-success">
              <span className="h-1.5 w-1.5 rounded-full bg-alphi-success" />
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
      <div className="border-b border-alphi-line">
        <div className="flex gap-0 overflow-x-auto">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={[
                'flex shrink-0 items-center gap-2 whitespace-nowrap px-4 py-2.5 text-sm font-semibold',
                'border-b-2 -mb-px transition-all duration-150',
                activeTab === tab.key
                  ? 'border-alphi-accent text-alphi-accent'
                  : 'border-transparent text-alphi-inkmuted hover:text-alphi-ink hover:border-alphi-line',
              ].join(' ')}
            >
              {tab.label}
              {tab.count > 0 && (
                <span className={[
                  'rounded-full px-1.5 py-0.5 text-xs font-bold',
                  activeTab === tab.key
                    ? 'bg-alphi-accenttint text-alphi-accent'
                    : 'bg-alphi-band text-alphi-inkmuted',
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
              <div className="flex items-center gap-2 rounded-lg border border-alphi-accent/40 bg-alphi-accenttint px-4 py-2.5">
                <span className="text-xs text-alphi-accent font-semibold">🔬 ALPHI detectó</span>
                <span className="text-xs text-alphi-accent">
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
              borderColor="border-alphi-success"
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
              borderColor="border-alphi-danger"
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
            arms={localSpec.arms ?? []}
            isDraft={isDraft}
            onSaveVisit={saveVisit}
            onSaveArms={saveArms}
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
