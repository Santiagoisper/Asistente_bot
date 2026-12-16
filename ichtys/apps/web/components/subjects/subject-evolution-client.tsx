'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { mergeDictationAddition, NOT_MENTIONED, studyDictationPrompts, type ProtocolVisit } from '@ichtys/clinical'
import { bloodPressureProposalLabel, uniqueConditions } from '../../lib/subjects/proposal-display'
import { newerDraftNotice, specPendingApprovalNotice, unapprovedSpecNotice } from '../../lib/subjects/spec-notice'
import { optionValueForVisitName, visitForLabel, visitOptions } from '../../lib/subjects/visit-labels'
import { DictationPanel, type DictationRecording, type DictationSource } from './dictation-panel'
import { DictationGuide } from './dictation-guide'
import { pickerVisitsFrom, suggestedVisitName } from '../../lib/visitas/agenda-picker'
import { SubjectConsentsCard } from './subject-consents-card'
import { VisitPackageCopyButton } from './visit-package-copy-button'
import { ProfileUnreadableNotice } from './profile-unreadable-notice'
import { profileWriteErrorMessage, PROPOSAL_OF_VOIDED_EVOLUTION_CODE, PROPOSAL_OF_VOIDED_EVOLUTION_MESSAGE } from '../../lib/subjects/profile-write-messages'
import { rateLimitedSaveMessage } from '../../lib/security/rate-limit-message'
import { addRecordingTake, clampTakesCount, groupAudiosByEvolution, uploadNotice, uploadRecordingTakes, uploadsSettled, type AudioListingItem } from '../../lib/dictation/takes'
import { criterionStatusLabel } from '../../lib/subjects/screening-labels'
import { EvolutionAudios, type EvolutionAudioInfo } from './evolution-audio'
import { EvolutionBody, type EvolutionVoidInfo } from './evolution-body'
import { EvolutionVoidControl, type VoidConfirmation, type VoidFeedback } from './evolution-void-control'
import { ProfileSummary, type ProfileLabView } from './profile-summary'
import { VoidedOriginNoticeCard } from './voided-origin-notice'
import { VoidedOriginReviewForm, type RetireChoice } from './voided-origin-review'
import { labNamesFromEvolution, retireErrorMessage, storedBloodPressureText, voidedOriginNotice } from '../../lib/subjects/voided-origin'
import { SCREENING_NOT_READ, VOID_HISTORY_NOT_REREAD, voidDoneMessage, voidErrorMessage, type VoidOutcome } from '../../lib/subjects/evolution-void-screen'
import { formatDateTime } from '../../lib/os/date-time'
import { measurementSection, type MeasurementSection } from '../../lib/subjects/profile-sections'

/**
 * Rótulos de la propuesta de perfil (recorrido de punta a punta, 19/11, R-07): peso y talla no
 * son laboratorio, y la misma condición escrita de dos formas («DM2» y «diabetes tipo 2») se
 * muestra una vez. Solo pantalla: lo que se acepta no cambia.
 */
const PROPOSAL_SECTION_LABEL: Record<MeasurementSection, string> = {
  laboratorio: 'Laboratorio',
  vitales: 'Signos vitales',
  antropometria: 'Antropometría',
}


interface EvolutionItem {
  id: string
  visitLabel: string | null
  /** `null`: evolución anulada cuyo texto no le corresponde a quien mira (D24). */
  content: string | null
  /** Registrada por error en este sujeto. Falta en la respuesta de una versión anterior. */
  voided?: EvolutionVoidInfo | null
  /** La pantalla le ofrece a esta persona declarar el error en esta evolución. Falta en una versión anterior. */
  canVoid?: boolean
  /** Cuántas tomas tuvo el dictado (D22). Falta en la respuesta de una versión anterior. */
  dictationTakes?: number | null
  createdAt: string
}

type FieldConfidenceLevel = 'high' | 'medium' | 'low'

interface PatientProfileView {
  demographics?: { ageYears?: number }
  vitals?: { bloodPressureLabel?: string; systolic?: number; diastolic?: number }
  labs: ProfileLabView[]
  medications: Array<{ name: string; dose?: string; frequency?: string }>
  conditions: string[]
  fieldConfidence?: {
    ageYears?: FieldConfidenceLevel
    bloodPressure?: FieldConfidenceLevel
    labs?: Record<string, FieldConfidenceLevel>
    medications?: Record<string, FieldConfidenceLevel>
    conditions?: Record<string, FieldConfidenceLevel>
  }
  lastUpdatedAt?: string
  pendingLabReview?: {
    requiresHumanReview: true
    extractedAt: string
    labs: Array<{ name: string; value: number; unit?: string }>
    redactedSourcePreview?: string
  }
  /** Lo que se extrajo de una evolución y todavía nadie aceptó: no es parte del perfil. */
  /** Evoluciones anuladas por las que una persona ya revisó el perfil (D24). Lo retirado no viaja. */
  retiredFrom?: Array<{ evolutionId: string; retiredAt: string }>
  pendingEvolutionProposals?: Array<{
    requiresHumanReview: true
    evolutionId: string
    extractedAt: string
    facts: {
      ageYears?: number
      systolic?: number
      diastolic?: number
      labs: Array<{ name: string; value: number; unit?: string }>
      medications: Array<{ name: string; dose?: string; frequency?: string }>
      conditions: string[]
    }
  }>
}

interface ScreeningAssessment {
  criterionNumber: string
  criterionText: string
  kind: 'inclusion' | 'exclusion'
  status: 'pass' | 'fail' | 'unknown'
  reason: string
  sourcePages?: number[]
  /** Dato que falta para resolverlo; de acá sale la guía del estudio. */
  missing?: string[]
}

interface SubjectEvolutionClientProps {
  studyId: string
  subjectId: string
  /** Zona del centro (la de la organización). La carga la página del servidor: el navegador no la conoce. */
  timeZone: string
}

const STATUS_STYLES: Record<ScreeningAssessment['status'], string> = {
  pass: 'bg-alphi-successsoft text-alphi-success border-alphi-success/40',
  fail: 'bg-alphi-dangersoft text-alphi-danger border-alphi-danger/40',
  unknown: 'bg-alphi-band text-alphi-inkmuted border-alphi-line',
}

const CONFIDENCE_STYLES: Record<FieldConfidenceLevel, string> = {
  high: 'bg-alphi-successsoft text-alphi-success',
  medium: 'bg-alphi-warningsoft text-alphi-warning',
  low: 'bg-alphi-disabledbg text-alphi-inkmuted',
}

const CONFIDENCE_LABELS: Record<FieldConfidenceLevel, string> = {
  high: 'Alta',
  medium: 'Media',
  low: 'Baja',
}

function ConfidenceBadge({ level }: { level?: FieldConfidenceLevel }) {
  if (!level) return null
  return (
    <span
      className={`ml-2 inline-flex rounded-sm px-1.5 py-0.5 text-[10px] font-semibold ${CONFIDENCE_STYLES[level]}`}
      title={`Confianza de extracción: ${CONFIDENCE_LABELS[level]}`}
    >
      {CONFIDENCE_LABELS[level]}
    </span>
  )
}

function ProtocolPageLinks({
  documentId,
  pages,
}: {
  documentId: string | null
  pages?: number[]
}) {
  if (!documentId || !pages?.length) return null
  const unique = [...new Set(pages)].sort((a, b) => a - b).slice(0, 3)
  return (
    <span className="mt-1 block text-[10px]">
      {unique.map((page) => (
        <a
          key={page}
          href={`/api/documents/${encodeURIComponent(documentId)}/page/${page}`}
          target="_blank"
          rel="noopener noreferrer"
          className="mr-2 font-semibold text-alphi-accent hover:underline"
        >
          Ver p.{page} en protocolo
        </a>
      ))}
    </span>
  )
}

/** El código de error que devolvió la ruta, o uno genérico si la respuesta no trae cuerpo legible. */
async function errorCode(res: Response): Promise<string> {
  const body: unknown = await res.json().catch(() => null)
  const code = typeof body === 'object' && body !== null ? (body as { error?: unknown }).error : null
  return typeof code === 'string' ? code : 'request_failed'
}

const codeOf = (err: unknown): string | null => (err instanceof Error ? err.message : null)

export default function SubjectEvolutionClient({ studyId, subjectId, timeZone }: SubjectEvolutionClientProps) {
  const [subjectCode, setSubjectCode] = useState<string>('…')
  const [evolutions, setEvolutions] = useState<EvolutionItem[]>([])
  const [profile, setProfile] = useState<PatientProfileView | null>(null)
  const [assessments, setAssessments] = useState<ScreeningAssessment[]>([])
  const [protocolDocumentId, setProtocolDocumentId] = useState<string | null>(null)
  const [specAvailable, setSpecAvailable] = useState(false)
  const [specNotice, setSpecNotice] = useState<string | null>(null)
  // C5: sin protocolo aprobado no hay evaluación; con aprobado y un borrador más nuevo, se dice cuál se usa.
  const [specPendingNotice, setSpecPendingNotice] = useState<string | null>(null)
  const [newerDraft, setNewerDraftNotice] = useState<string | null>(null)
  // Sin protocolo aprobado, la guía muestra igual los procedimientos de la visita y avisa que salen de un borrador.
  const [visitsFromDraft, setVisitsFromDraft] = useState(false)
  /** Las visitas del cronograma del protocolo, con sus procedimientos. */
  const [protocolVisits, setProtocolVisits] = useState<ProtocolVisit[]>([])
  /** Lo guardado de este sujeto no se pudo leer: la ficha lo dice en vez de mostrar un perfil vacío. */
  const [profileUnreadable, setProfileUnreadable] = useState(false)
  const [content, setContent] = useState('')
  // Presente cuando el texto del cuadro salió de un dictado: viaja al registro al guardar.
  const [dictationSource, setDictationSource] = useState<DictationSource | null>(null)
  // La grabación espera acá: sale del equipo recién cuando la persona guarda la evolución.
  // Una grabación por toma (D22); se suben recién cuando la persona guarda la evolución.
  const [dictationRecordings, setDictationRecordings] = useState<Array<DictationRecording & { take: number }>>([])
  // Cuántas tomas se dictaron en este borrador: la grabación de cada una lleva ese número.
  const dictationTakeRef = useRef(0)
  const [audios, setAudios] = useState<Record<string, EvolutionAudioInfo[]>>({})
  // El listado de grabaciones se pudo leer. Si no, no se afirma que de una toma no quedó grabación.
  const [audiosKnown, setAudiosKnown] = useState(false)
  // De qué evoluciones anuladas entró algo al perfil (D24). `null`: no se pudo consultar.
  const [acceptedFromVoided, setAcceptedFromVoided] = useState<string[] | null>([])
  // Revisión del perfil por una evolución anulada (D24, 4 bis): cuál está abierta, y su estado.
  const [reviewing, setReviewing] = useState<string | null>(null)
  const [reviewBusy, setReviewBusy] = useState(false)
  const [reviewError, setReviewError] = useState<string | null>(null)
  // Declarar que una evolución se registró en el sujeto equivocado: cuál está abierta, y qué pasó.
  const [voiding, setVoiding] = useState<string | null>(null)
  const [voidBusy, setVoidBusy] = useState(false)
  const [voidFeedback, setVoidFeedback] = useState<(VoidFeedback & { evolutionId: string }) | null>(null)
  /**
   * Evoluciones que el servidor confirmó como registradas por error y que la historia en pantalla
   * todavía no refleja: se vacía cuando la historia se vuelve a leer bien. Mientras tanto no se
   * ofrece declararlas de nuevo.
   */
  const [voidsNotReread, setVoidsNotReread] = useState<string[]>([])
  /**
   * Evoluciones cuya propuesta pendiente el servidor dijo que retiró al anular. El perfil en
   * pantalla puede seguir trayéndola hasta la próxima lectura que salga bien: no se ofrece.
   */
  const [proposalsRetired, setProposalsRetired] = useState<string[]>([])
  /** El perfil y la elegibilidad en pantalla no son una lectura de ahora. Se dice, no se calla. */
  const [screeningNotRead, setScreeningNotRead] = useState(false)
  // Cuándo se leyó la lista: con eso se sabe si una grabación todavía puede estar subiendo.
  const [listedAt, setListedAt] = useState(0)
  // Evoluciones cuyas grabaciones terminó de subir esta misma pantalla: de esas ya se sabe.
  const [uploadsDoneFor, setUploadsDoneFor] = useState<ReadonlySet<string>>(new Set())
  const [audioNotice, setAudioNotice] = useState<string | null>(null)
  /** Sube con cada guardado: le avisa al panel de dictado que vuelva al inicio. */
  const [savedCount, setSavedCount] = useState(0)
  const [visitLabel, setVisitLabel] = useState('')
  /** La visita que toca según las visitas registradas: se ofrece ya elegida, una sola vez por pantalla. */
  const [circuitVisit, setCircuitVisit] = useState<string | null>(null)
  const circuitAskedRef = useRef(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [piiWarnings, setPiiWarnings] = useState<string[]>([])
  const [labOcrText, setLabOcrText] = useState('')
  const [labBusy, setLabBusy] = useState(false)
  const [proposalBusy, setProposalBusy] = useState(false)
  // Nombres de medicamento que la persona corrigió en una propuesta, por evolución y nombre leído.
  const [medicationEdits, setMedicationEdits] = useState<Record<string, Record<string, string>>>({})

  /** Qué más decir en este estudio para este sujeto: sale de los criterios a revisar. */
  const studyPrompts = useMemo(() => studyDictationPrompts(assessments), [assessments])
  /** La visita del cronograma elegida en «¿Qué visita es?». Ninguna para «Sin indicar» y «No programada». */
  const protocolVisit = useMemo(() => visitForLabel(visitLabel, protocolVisits), [visitLabel, protocolVisits])
  /** El rótulo se elige de una lista: se guarda en claro y no puede ser texto libre. */
  const visitChoices = useMemo(() => visitOptions(protocolVisits), [protocolVisits])

  useEffect(() => {
    if (circuitAskedRef.current || protocolVisits.length === 0) return
    circuitAskedRef.current = true
    fetch(`/api/studies/${studyId}/subjects/${subjectId}/visitas`, { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) return
        const next = suggestedVisitName(pickerVisitsFrom(await res.json().catch(() => null)))
        const value = next ? optionValueForVisitName(protocolVisits, next) : null
        if (!value) return
        setCircuitVisit(value)
        setVisitLabel((current) => current || value)
      })
      .catch(() => undefined)
  }, [protocolVisits, studyId, subjectId])

  const loadScreening = useCallback(async () => {
    try {
      const res = await fetch(`/api/studies/${studyId}/subjects/${subjectId}/screening`)
      if (!res.ok) {
        // No bloquea la página, pero lo que queda a la vista es lo anterior, o nada: se avisa.
        setScreeningNotRead(true)
        return
      }
      const data = (await res.json()) as {
        profile: PatientProfileView
        assessments: ScreeningAssessment[]
        specAvailable: boolean
        specStatus?: string | null
        specVersion?: number | null
        specPendingApproval?: boolean
        pendingSpecVersion?: number | null
        protocolDocumentId?: string | null
        visits?: ProtocolVisit[]
        visitsFromDraft?: boolean
        profileUnreadable?: boolean
      }
      setProfile(data.profile)
      setAssessments(data.assessments)
      setSpecAvailable(data.specAvailable)
      setSpecNotice(data.specAvailable ? unapprovedSpecNotice(data.specStatus, data.specVersion) : null)
      const pending = data.specPendingApproval === true
      setSpecPendingNotice(pending && !data.specAvailable ? specPendingApprovalNotice(data.pendingSpecVersion) : null)
      setNewerDraftNotice(pending && data.specAvailable ? newerDraftNotice(data.specVersion, data.pendingSpecVersion) : null)
      setProtocolDocumentId(data.protocolDocumentId ?? null)
      setProtocolVisits(data.visits ?? [])
      setVisitsFromDraft(data.visitsFromDraft === true)
      setProfileUnreadable(data.profileUnreadable === true)
      // Lectura nueva: lo que trae es lo que hay, también si trae una propuesta de una anulada.
      setProposalsRetired([])
      setScreeningNotRead(false)
    } catch {
      // screening es complementario: no bloquea la página, pero no se calla.
      setScreeningNotRead(true)
    }
  }, [studyId, subjectId])

  const loadEvolutions = useCallback(async (quiet = false) => {
    // `quiet`: releer sin vaciar la lista, para no cerrar lo que la persona tiene abierto en ella.
    if (!quiet) setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/studies/${studyId}/subjects/${subjectId}/evolutions`)
      if (res.status === 403) {
        setError('Sin acceso PHI para este sujeto.')
        return
      }
      if (res.status === 503) {
        setError('Esta instalación no tiene configurado el cifrado de datos clínicos. No se guardó nada. Avisá a quien administra la plataforma.')
        return
      }
      if (!res.ok) throw new Error('fetch_failed')
      const data = (await res.json()) as { subjectCode: string; evolutions: EvolutionItem[] }
      setSubjectCode(data.subjectCode)
      // Hasta leer el listado de grabaciones no se sabe cuáles hay: mientras, no se afirma nada.
      setAudiosKnown(false)
      setEvolutions(data.evolutions)
      // La historia es la de ahora: ya dice cuáles están anuladas.
      setVoidsNotReread([])
      setListedAt(Date.now())
      // Qué evoluciones tienen grabación. Si esto falla, la lista se muestra igual.
      try {
        const audioRes = await fetch(`/api/studies/${studyId}/subjects/${subjectId}/dictation-audios`)
        if (audioRes.ok) {
          const listing = (await audioRes.json()) as { audios: AudioListingItem[] }
          setAudios(groupAudiosByEvolution(listing.audios))
          setAudiosKnown(true)
        }
      } catch {
        setAudios({})
      }
      // Solo si hay alguna anulada: de cuáles entró algo al perfil. Si falla, se dice que no se sabe.
      if (data.evolutions.some((evo) => evo.voided)) {
        try {
          const originRes = await fetch(`/api/studies/${studyId}/subjects/${subjectId}/profile/voided-origin`)
          setAcceptedFromVoided(originRes.ok ? ((await originRes.json()) as { acceptedFrom: string[] }).acceptedFrom : null)
        } catch {
          setAcceptedFromVoided(null)
        }
      } else {
        setAcceptedFromVoided([])
      }
      await loadScreening()
    } catch {
      setError('No se pudieron cargar las evoluciones.')
    } finally {
      setLoading(false)
    }
  }, [studyId, subjectId, loadScreening])

  useEffect(() => {
    void loadEvolutions()
  }, [loadEvolutions])

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!content.trim()) return
    setSaving(true)
    setError(null)
    setPiiWarnings([])
    const takesCount = clampTakesCount(dictationTakeRef.current)
    try {
      const res = await fetch(`/api/studies/${studyId}/subjects/${subjectId}/evolutions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: content.trim(),
          visitLabel: visitLabel.trim() || undefined,
          // Los apartados sin dictar se cuentan sobre el texto que se guarda, no sobre el borrador.
          // Y cuántas tomas tuvo el dictado: queda con la evolución (D22).
          ...(dictationSource
            ? {
                source: {
                  ...dictationSource,
                  missingBlocks: content.split('\n').filter((line) => line.trimEnd().endsWith(NOT_MENTIONED)).length,
                  ...(takesCount !== undefined ? { takes: takesCount } : {}),
                },
              }
            : {}),
        }),
      })
      const data = (await res.json()) as { id?: string; piiWarnings?: string[]; error?: string; retryAfterSeconds?: number }
      if (res.status === 429) {
        // Límite de pedidos: no se guardó nada y el texto queda en pantalla.
        setError(rateLimitedSaveMessage(data.retryAfterSeconds))
        return
      }
      if (res.status === 503) {
        setError('Esta instalación no tiene configurado el cifrado de datos clínicos. No se guardó nada. Avisá a quien administra la plataforma.')
        return
      }
      if (res.status === 400 && data.error === 'invalid_visit_label') {
        setError('La visita elegida ya no está en la lista de este estudio. No se guardó nada. Elegila de nuevo y guardá.')
        setVisitLabel('')
        return
      }
      if (res.status === 409 && data.error === 'subject_mismatch') {
        setError(
          `Este dictado se confirmó para otro sujeto, no para ${subjectCode}. No se guardó nada. Descartá el dictado y volvé a dictar en el sujeto correcto.`,
        )
        return
      }
      if (!res.ok) throw new Error(data.error ?? 'save_failed')
      if (data.piiWarnings?.length) setPiiWarnings(data.piiWarnings)
      // La evolución ya está guardada. La grabación va después y, si falla, se avisa: no se pierde el texto.
      setAudioNotice(null)
      if (dictationSource && dictationRecordings.length > 0 && data.id) {
        const uploaded = await uploadRecordingTakes({
          url: `/api/studies/${studyId}/subjects/${subjectId}/evolutions/${data.id}/audio`,
          takes: dictationRecordings,
        })
        setAudioNotice(uploadNotice(uploaded))
      }
      // Acá ya no queda ninguna grabación de esta evolución por subir: lo que falte, falta.
      const savedId = data.id
      if (dictationSource && savedId) setUploadsDoneFor((previous) => new Set(previous).add(savedId))
      setContent('')
      setDictationSource(null)
      setDictationRecordings([])
      dictationTakeRef.current = 0
      setSavedCount((value) => value + 1)
      setVisitLabel('')
      await loadEvolutions()
    } catch {
      setError('No se pudo guardar la evolución.')
    } finally {
      setSaving(false)
    }
  }

  async function handleLabExtract(e: React.FormEvent) {
    e.preventDefault()
    if (!labOcrText.trim()) return
    setLabBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/studies/${studyId}/subjects/${subjectId}/labs/extract`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: labOcrText.trim() }),
      })
      if (!res.ok) throw new Error(await errorCode(res))
      setLabOcrText('')
      await loadScreening()
    } catch (err) {
      setError(profileWriteErrorMessage(codeOf(err)) ?? 'No se pudieron extraer labs del texto. Verificá el formato.')
    } finally {
      setLabBusy(false)
    }
  }

  async function handleLabConfirm() {
    setLabBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/studies/${studyId}/subjects/${subjectId}/labs/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      if (!res.ok) throw new Error(await errorCode(res))
      await loadScreening()
    } catch (err) {
      setError(profileWriteErrorMessage(codeOf(err)) ?? 'No se pudo confirmar la revisión de labs.')
    } finally {
      setLabBusy(false)
    }
  }

  async function handleLabReject() {
    setLabBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/studies/${studyId}/subjects/${subjectId}/labs/reject`, {
        method: 'POST',
      })
      if (!res.ok) throw new Error(await errorCode(res))
      await loadScreening()
    } catch (err) {
      setError(profileWriteErrorMessage(codeOf(err)) ?? 'No se pudo descartar la revisión de labs.')
    } finally {
      setLabBusy(false)
    }
  }

  /**
   * Una persona declara que una evolución se registró en el sujeto equivocado (D24, punto 1).
   * Viaja el código que confirmó en el diálogo. Salga o no, se vuelve a leer la historia: lo que
   * se muestra después es lo que quedó, no lo que se supone.
   */
  async function handleVoid(evolutionId: string, confirmation: VoidConfirmation) {
    setVoidBusy(true)
    setVoidFeedback(null)
    let feedback: VoidFeedback
    try {
      const res = await fetch(`/api/studies/${studyId}/subjects/${subjectId}/evolutions/${evolutionId}/void`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'wrong_subject', ...confirmation }),
      })
      if (res.ok) {
        const outcome = (await res.json().catch(() => ({}))) as VoidOutcome
        feedback = { kind: 'done', text: voidDoneMessage(outcome) }
        setVoiding(null)
        // Confirmado por el servidor. Hasta volver a leer, la copia en pantalla es de antes:
        // no se ofrece declararla otra vez ni la propuesta que se retiró, y el perfil no es de ahora.
        setVoidsNotReread((prev) => [...prev, evolutionId])
        if (outcome.proposalRetired === true) setProposalsRetired((prev) => [...prev, evolutionId])
        setScreeningNotRead(true)
      } else {
        const code = await errorCode(res)
        feedback = { kind: 'error', text: voidErrorMessage(res.status, code) }
        // «Ya figuraba»: el servidor prueba que está declarada, aunque no por este pedido. Hasta
        // volver a leer la historia tampoco se ofrece de nuevo. De la propuesta no dijo nada.
        if (code === 'already_voided') {
          setVoiding(null)
          setVoidsNotReread((prev) => [...prev, evolutionId])
        }
      }
    } catch {
      feedback = { kind: 'error', text: voidErrorMessage(0, 'request_failed') }
    }
    setVoidFeedback({ evolutionId, ...feedback })
    try {
      await loadEvolutions(true)
    } finally {
      setVoidBusy(false)
    }
  }

  /** Una persona retira del perfil lo que entró desde una evolución anulada. Ningún rechazo se traga. */
  async function handleRetire(evolutionId: string, choice: RetireChoice) {
    setReviewBusy(true)
    setReviewError(null)
    try {
      const res = await fetch(`/api/studies/${studyId}/subjects/${subjectId}/profile/voided-origin/retire`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          evolutionId,
          confirmedSubjectCode: subjectCode,
          ...(choice.removeAge ? { removeAge: true } : {}),
          ...(choice.removeBloodPressure ? { removeBloodPressure: true } : {}),
          medications: choice.medications,
          conditions: choice.conditions,
          ...(choice.nothingToRetire ? { nothingToRetire: true } : {}),
        }),
      })
      if (res.ok) {
        setReviewing(null)
      } else {
        setReviewError(retireErrorMessage(res.status, await errorCode(res)))
      }
      // Salió o no, se vuelve a leer: el perfil pudo cambiar, y la lista tiene que ser la de ahora.
      await loadScreening()
    } catch {
      setReviewError(retireErrorMessage(0, 'request_failed'))
    } finally {
      setReviewBusy(false)
    }
  }

  async function handleProposal(evolutionId: string, decision: 'confirm' | 'reject') {
    setProposalBusy(true)
    setError(null)
    try {
      const edited = decision === 'confirm'
        ? Object.entries(medicationEdits[evolutionId] ?? {})
            .map(([from, to]) => ({ from, to: to.trim() }))
            .filter((edit) => edit.to !== '' && edit.to !== edit.from)
        : []
      const res = await fetch(`/api/studies/${studyId}/subjects/${subjectId}/profile/proposals/${evolutionId}/${decision}`, {
        method: 'POST',
        ...(edited.length > 0 ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ medications: edited }) } : {}),
      })
      const code = res.ok ? null : await errorCode(res)
      // 409: otra persona ya la resolvió. Se recarga y se muestra lo que hay. Salvo que la
      // evolución se haya anulado (D24): la propuesta sigue ahí, y hay que decir por qué no entra.
      if (!res.ok && (res.status !== 409 || code === PROPOSAL_OF_VOIDED_EVOLUTION_CODE)) throw new Error(code ?? 'request_failed')
      await loadScreening()
    } catch (err) {
      setError(
        (codeOf(err) === PROPOSAL_OF_VOIDED_EVOLUTION_CODE ? PROPOSAL_OF_VOIDED_EVOLUTION_MESSAGE : null) ??
          profileWriteErrorMessage(codeOf(err)) ??
          (decision === 'confirm' ? 'No se pudo aceptar la propuesta. El perfil no cambió.' : 'No se pudo descartar la propuesta.'),
      )
    } finally {
      setProposalBusy(false)
    }
  }

  const pendingProposals = (profile?.pendingEvolutionProposals ?? []).filter((proposal) => !proposalsRetired.includes(proposal.evolutionId))
  const voidedOrigin = voidedOriginNotice({
    labs: profile?.labs ?? [],
    voided: evolutions.filter((evo) => evo.voided).map((evo) => ({ id: evo.id, createdAt: evo.createdAt })),
    acceptedFrom: acceptedFromVoided ?? [],
    reviewed: (profile?.retiredFrom ?? []).map((entry) => entry.evolutionId),
  })
  const pendingLabs = profile?.pendingLabReview
  const hasProfileData =
    profile &&
    (profile.demographics?.ageYears ||
      storedBloodPressureText(profile.vitals) ||
      profile.labs.length > 0 ||
      profile.medications.length > 0 ||
      profile.conditions.length > 0 ||
      pendingLabs?.requiresHumanReview)


  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <Link
            href={`/studies/${studyId}/subjects`}
            className="text-xs font-semibold text-alphi-accent hover:underline"
          >
            ← Volver a sujetos
          </Link>
          <h2 className="mt-2 font-mono text-[2rem] leading-[2.375rem] font-bold text-alphi-ink">{subjectCode}</h2>
          <p className="text-sm text-alphi-inkmuted">Evolución clínica — screening + labs OCR con revisión humana</p>
        </div>
        {/* Nivel A (ADR paquete-de-visita): el texto lo arma el servidor; acá solo se copia. */}
        <VisitPackageCopyButton
          studyId={studyId}
          subjectId={subjectId}
          hasSavedEvolution={evolutions.some((evo) => !evo.voided)}
        />
      </div>

      {/* Arriba de todo: lo que se ve vacío más abajo está vacío porque no se pudo leer. */}
      {profileUnreadable ? <ProfileUnreadableNotice /> : null}

      {/* La constancia de lectura y conformidad del sujeto: el médico la ve cuando quiera (diseño v2). */}
      <SubjectConsentsCard studyId={studyId} subjectId={subjectId} timeZone={timeZone} />

      <form onSubmit={handleSave} className="space-y-4 rounded-lg border border-alphi-line bg-alphi-band/20 p-4">
        <h3 className="text-b-section uppercase tracking-wide text-alphi-inkmuted">Nueva evolución</h3>

        {/* Dos columnas: a la izquierda se graba, se revisa y se guarda; a la derecha, la guía, siempre a la vista. */}
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="min-w-0 space-y-4">
        <DictationPanel
          subjectCode={subjectCode}
          studyId={studyId}
          subjectId={subjectId}
          resetSignal={savedCount}
          onDraft={(draft, source, recording) => {
            // Lo dictado va al mismo cuadro donde se escribe. Si ya había texto, lo nuevo se suma
            // a su apartado (D16): no se pisa nada de lo que ya estaba.
            setContent((previous) => mergeDictationAddition(previous, draft))
            setDictationSource((previous) =>
              previous
                ? {
                    ...source,
                    durationSec: previous.durationSec + source.durationSec,
                    corrections: previous.corrections + source.corrections,
                    repetitions: previous.repetitions + source.repetitions,
                  }
                : source,
            )
            // Una grabación por toma, hasta el tope, con el número de la toma dictada (D22).
            dictationTakeRef.current += 1
            const takeNumber = dictationTakeRef.current
            setDictationRecordings((previous) => addRecordingTake(previous, recording, takeNumber))
          }}
          onDiscard={() => {
            setContent('')
            setDictationSource(null)
            setDictationRecordings([])
            dictationTakeRef.current = 0
          }}
        />

        <div>
          <label htmlFor="content" className="text-b-label mb-1 block">
            Evolución clínica
          </label>
          <textarea
            id="content"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={Math.min(22, Math.max(8, content.split('\n').length + 2))}
            placeholder="Escribila acá o dictala con el micrófono de arriba: lo dictado aparece en este cuadro para que lo revises antes de guardar."
            className="w-full rounded-lg border border-alphi-line bg-alphi-surface px-3 py-2 text-sm leading-relaxed"
          />
          {dictationSource ? (
            <p className="mt-1 text-xs font-medium text-alphi-warning">Texto generado a partir de un dictado. Comparalo con lo que dijiste antes de guardar.</p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <label htmlFor="visitLabel" className="text-b-label mb-1 block">
              ¿Qué visita es? (opcional)
            </label>
            <select
              id="visitLabel"
              value={visitLabel}
              onChange={(e) => setVisitLabel(e.target.value)}
              className="w-64 max-w-full rounded-lg border border-alphi-line bg-alphi-surface px-3 py-2 text-sm"
            >
              <option value="">Sin indicar</option>
              {visitChoices.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.text}
                </option>
              ))}
            </select>
            <p className="mt-1 max-w-sm text-xs text-alphi-inkmuted">
              {circuitVisit ? `Según las visitas registradas, a este paciente le toca: ${circuitVisit}. ` : ''}
              {protocolVisits.length > 0 ? 'Son las visitas del cronograma del protocolo.' : 'Este estudio todavía no tiene cronograma extraído: es una lista corta.'}{' '}
              Sirve para encontrarla después: aparece junto a la fecha en el historial. No forma parte del texto clínico.
            </p>
          </div>
          <button type="submit" disabled={saving || !content.trim()} className="b-btn b-btn-s b-btn-primary px-6 py-3 text-base">
            {saving ? 'Guardando…' : 'Guardar evolución'}
          </button>
        </div>
        </div>
        <DictationGuide
          studyPrompts={studyPrompts}
          unapprovedProtocol={specNotice !== null || visitsFromDraft}
          visit={protocolVisit}
          visitsAvailable={protocolVisits.length > 0}
        />
        </div>
      </form>

      <form
        onSubmit={handleLabExtract}
        className="space-y-3 rounded-lg border border-alphi-line bg-alphi-surface p-4"
      >
        <h3 className="text-b-section uppercase tracking-wide text-alphi-inkmuted">
          Labs OCR (requiere confirmación)
        </h3>
        <p className="text-xs text-alphi-inkmuted">
          Pegá texto de un informe de laboratorio. Los analitos detectados quedan pendientes hasta que
          confirmes — no se aplican al perfil automáticamente.
        </p>
        <textarea
          value={labOcrText}
          onChange={(e) => setLabOcrText(e.target.value)}
          rows={5}
          placeholder={'Paciente: …\nHbA1c: 8,2 %\nGlucosa en ayunas: 142 mg/dL'}
          className="w-full rounded-lg border border-alphi-line px-3 py-2 text-sm leading-relaxed"
        />
        <button
          type="submit"
          disabled={labBusy || !labOcrText.trim() || Boolean(pendingLabs?.requiresHumanReview)}
          className="b-btn b-btn-s b-btn-secondary text-sm"
        >
          {labBusy ? 'Extrayendo…' : 'Extraer labs (pendiente revisión)'}
        </button>
      </form>

      {pendingLabs?.requiresHumanReview && (
        <div className="rounded-lg border border-alphi-warning/40 bg-alphi-warningsoft px-4 py-3">
          <p className="text-sm font-semibold text-alphi-warning">Revisión humana requerida</p>
          <ul className="mt-2 space-y-1 text-sm text-alphi-ink">
            {pendingLabs.labs.map((lab) => (
              <li key={lab.name}>
                {lab.name}: {lab.value}
                {lab.unit ? ` ${lab.unit}` : ''}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleLabConfirm()}
              disabled={labBusy}
              className="b-btn b-btn-s b-btn-primary text-sm"
            >
              Confirmar y aplicar al perfil
            </button>
            <button
              type="button"
              onClick={() => void handleLabReject()}
              disabled={labBusy}
              className="rounded-lg border border-alphi-warning px-3 py-1.5 text-sm font-semibold text-alphi-warning hover:bg-alphi-warningsoft"
            >
              Descartar
            </button>
          </div>
        </div>
      )}

      {pendingProposals.map((proposal) => (
        <div key={proposal.evolutionId} className="rounded-lg border border-alphi-warning/40 bg-alphi-warningsoft px-4 py-3">
          <p className="text-sm font-semibold text-alphi-warning">Propuesta para el perfil: falta que una persona la revise</p>
          <p className="mt-1 text-xs text-alphi-warning">
            Esto se leyó automáticamente en una evolución. Todavía no forma parte del perfil ni del screening. Comparalo con la evolución antes de aceptar. Si un medicamento está mal escrito, corregí el nombre en su casillero.
          </p>
          <ul className="mt-2 space-y-1 text-sm text-alphi-ink">
            {proposal.facts.ageYears !== undefined ? <li>Edad: {proposal.facts.ageYears} años</li> : null}
            {bloodPressureProposalLabel(proposal.facts) ? <li>{bloodPressureProposalLabel(proposal.facts)}</li> : null}
            {proposal.facts.labs.map((lab) => (
              <li key={`lab-${lab.name}`}>
                {PROPOSAL_SECTION_LABEL[measurementSection(lab.name)]} · {lab.name}: {lab.value}
                {lab.unit ? ` ${lab.unit}` : ''}
              </li>
            ))}
            {proposal.facts.medications.map((med) => (
              <li key={`med-${med.name}`}>
                Medicación ·{' '}
                <input
                  type="text"
                  aria-label={`Nombre del medicamento: ${med.name}`}
                  maxLength={120}
                  value={medicationEdits[proposal.evolutionId]?.[med.name] ?? med.name}
                  onChange={(event) => {
                    const value = event.target.value
                    setMedicationEdits((prev) => ({ ...prev, [proposal.evolutionId]: { ...prev[proposal.evolutionId], [med.name]: value } }))
                  }}
                  className="rounded-sm border border-alphi-warning bg-alphi-surface px-1 py-0.5 text-sm"
                />
                {med.dose ? ` ${med.dose}` : ''}
                {med.frequency ? ` ${med.frequency}` : ''}
              </li>
            ))}
            {uniqueConditions(proposal.facts.conditions).map((condition) => (
              <li key={`cond-${condition}`}>Condición · {condition}</li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleProposal(proposal.evolutionId, 'confirm')}
              disabled={proposalBusy}
              className="b-btn b-btn-s b-btn-primary text-sm"
            >
              Aceptar y sumar al perfil
            </button>
            <button
              type="button"
              onClick={() => void handleProposal(proposal.evolutionId, 'reject')}
              disabled={proposalBusy}
              className="rounded-lg border border-alphi-warning px-3 py-1.5 text-sm font-semibold text-alphi-warning hover:bg-alphi-warningsoft"
            >
              Descartar
            </button>
          </div>
        </div>
      ))}

      {piiWarnings.length > 0 && (
        <div className="rounded-lg border border-alphi-warning/40 bg-alphi-warningsoft px-4 py-3">
          <p className="text-xs font-semibold text-alphi-warning">Alerta de posible PII detectada:</p>
          <ul className="mt-1 list-inside list-disc text-xs text-alphi-ink">
            {piiWarnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {audioNotice ? (
        <p role="status" className="rounded-sm border border-alphi-warning/40 bg-alphi-warningsoft px-3 py-2 text-sm text-alphi-warning">{audioNotice}</p>
      ) : null}

      {/* Mientras se vuelve a leer después de una declaración no se afirma que falló. */}
      {screeningNotRead && !voidBusy ? (
        <p role="alert" className="rounded-sm border border-alphi-warning/40 bg-alphi-warningsoft px-3 py-2 text-sm text-alphi-warning">{SCREENING_NOT_READ}</p>
      ) : null}

      {error && (
        <p role="alert" className="b-alert b-alert-danger px-4 py-2 text-sm text-alphi-danger">{error}</p>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-lg border border-alphi-line bg-alphi-surface p-4">
          <h3 className="mb-3 text-b-section uppercase tracking-wide text-alphi-inkmuted">
            Perfil extraído
          </h3>
          <VoidedOriginNoticeCard
            notice={voidedOrigin}
            checkFailed={acceptedFromVoided === null}
            actions={
              voidedOrigin ? (
                <div className="mt-3 space-y-2">
                  {voidedOrigin.evolutionIds.map((evolutionId) => {
                    const evolution = evolutions.find((evo) => evo.id === evolutionId)
                    const label = evolution ? `la evolución del ${new Date(evolution.createdAt).toLocaleDateString('es-AR')}` : 'esa evolución'
                    return reviewing === evolutionId ? (
                      <VoidedOriginReviewForm
                        key={evolutionId}
                        subjectCode={subjectCode}
                        evolutionLabel={label}
                        labNames={labNamesFromEvolution(profile?.labs ?? [], evolutionId)}
                        ageYears={profile?.demographics?.ageYears}
                        bloodPressure={storedBloodPressureText(profile?.vitals)}
                        medications={(profile?.medications ?? []).map((med) => med.name)}
                        conditions={profile?.conditions ?? []}
                        busy={reviewBusy}
                        error={reviewError}
                        onSubmit={(choice) => void handleRetire(evolutionId, choice)}
                        onCancel={() => {
                          setReviewing(null)
                          setReviewError(null)
                        }}
                      />
                    ) : (
                      <button
                        key={evolutionId}
                        type="button"
                        className="b-btn b-btn-s b-btn-secondary text-sm"
                        disabled={reviewBusy}
                        onClick={() => {
                          setReviewError(null)
                          setReviewing(evolutionId)
                        }}
                      >
                        Revisar el perfil por {label}
                      </button>
                    )
                  })}
                </div>
              ) : null
            }
          />
          {!hasProfileData ? (
            <p className="text-sm text-alphi-inkmuted">
              Guardá una evolución con datos estructurados (edad, HbA1c, PA, medicación) para ver el perfil.
            </p>
          ) : (
            profile && <ProfileSummary profile={profile} badge={(level) => <ConfidenceBadge level={level} />} />
          )}
          <p className="mt-3 text-[10px] text-alphi-inkmuted">
            Alta = heurística + LLM coinciden · Media = solo LLM · Baja = solo heurística
          </p>
        </section>

        <section className="rounded-lg border border-alphi-line bg-alphi-surface p-4">
          <h3 className="mb-3 text-b-section uppercase tracking-wide text-alphi-inkmuted">
            Screening (orientativo)
          </h3>
          {!specAvailable ? (
            specPendingNotice ? (
              <div
                role="note"
                data-testid="protocolo-sin-aprobar"
                className="rounded-sm border border-alphi-warning/40 bg-alphi-warningsoft px-3 py-2 text-sm text-alphi-warning"
              >
                <p className="font-medium">{specPendingNotice}</p>
                <a href={`/studies/${studyId}/spec`} className="mt-2 inline-block font-semibold underline">
                  Ir al protocolo extraído
                </a>
              </div>
            ) : (
            <p className="text-sm text-alphi-inkmuted">
              Extraé y aprobá el study spec del protocolo para evaluar criterios automáticamente.
            </p>
            )
          ) : (
            <>
            {/* El aviso va primero y siempre: un borrador sin revisar también puede haber omitido todos los criterios. */}
            {specNotice ? (
              <p
                role="note"
                className="mb-3 rounded-sm border border-alphi-warning/40 bg-alphi-warningsoft px-3 py-2 text-xs font-medium text-alphi-warning"
              >
                {specNotice}
              </p>
            ) : null}
            {newerDraft ? (
              <p role="note" data-testid="borrador-mas-nuevo" className="mb-3 rounded-sm border border-alphi-line bg-alphi-surface px-3 py-2 text-xs text-alphi-inkmuted">
                {newerDraft}{' '}
                <a href={`/studies/${studyId}/spec`} className="font-semibold underline">Ver el protocolo extraído</a>
              </p>
            ) : null}
            {assessments.length === 0 ? (
              <p className="text-sm text-alphi-inkmuted">Sin criterios en el spec del estudio.</p>
            ) : (
            <ul className="max-h-80 space-y-2 overflow-y-auto">
              {assessments.map((a) => (
                <li
                  key={`${a.kind}-${a.criterionNumber}`}
                  className={`rounded-sm border px-3 py-2 text-xs ${STATUS_STYLES[a.status]}`}
                >
                  <p className="font-semibold">
                    {a.kind === 'inclusion' ? 'Inclusión' : 'Exclusión'} #{a.criterionNumber} — {criterionStatusLabel(a.kind, a.status)}
                  </p>
                  <p className="mt-1 opacity-80">{a.reason}</p>
                  <ProtocolPageLinks documentId={protocolDocumentId} pages={a.sourcePages} />
                </li>
              ))}
            </ul>
            )}
            </>
          )}
          <p className="mt-3 text-[10px] leading-relaxed text-alphi-inkmuted">
            Apoyo a la decisión — el investigador valida inclusión/exclusión final. Reglas automáticas solo
            cuando hay datos en el perfil (p. ej. HbA1c numérico).
          </p>
        </section>
      </div>

      <div>
        <h3 className="mb-3 text-b-section uppercase tracking-wide text-alphi-inkmuted">Historial</h3>
        {loading ? (
          <p className="text-sm text-alphi-inkmuted">Cargando…</p>
        ) : evolutions.length === 0 ? (
          <p className="text-sm text-alphi-inkmuted">Sin evoluciones guardadas.</p>
        ) : (
          <ul className="space-y-4">
            {evolutions.map((evo) => (
              <li key={evo.id} className="rounded-lg border border-alphi-line bg-alphi-surface p-4">
                <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-alphi-inkmuted">
                  <time dateTime={evo.createdAt}>
                    {formatDateTime(evo.createdAt, timeZone)}
                  </time>
                  {evo.visitLabel && (
                    <span className="inline-flex items-center rounded-full border border-alphi-line bg-alphi-band px-2 py-0.5 text-[10px] font-semibold text-alphi-inkmuted">{evo.visitLabel}</span>
                  )}
                </div>
                <EvolutionBody content={evo.content} voided={evo.voided ?? null} />
                <EvolutionVoidControl
                  subjectCode={subjectCode}
                  evolutionLabel={`la evolución del ${formatDateTime(evo.createdAt, timeZone)}`}
                  voided={Boolean(evo.voided)}
                  allowed={evo.canVoid === true && !voidsNotReread.includes(evo.id)}
                  open={voiding === evo.id}
                  busy={voidBusy}
                  feedback={voidFeedback?.evolutionId === evo.id ? voidFeedback : null}
                  onOpen={() => {
                    // Con una declaración en curso no se abre otra.
                    if (voidBusy) return
                    setVoidFeedback(null)
                    setVoiding(evo.id)
                  }}
                  onCancel={() => setVoiding(null)}
                  onConfirm={(confirmation) => void handleVoid(evo.id, confirmation)}
                />
                {voidsNotReread.includes(evo.id) && !voidBusy ? (
                  <p role="alert" className="mt-2 rounded-sm border border-alphi-warning/40 bg-alphi-warningsoft px-3 py-2 text-sm text-alphi-warning">{VOID_HISTORY_NOT_REREAD}</p>
                ) : null}
                <EvolutionAudios
                  studyId={studyId}
                  subjectId={subjectId}
                  audios={audios[evo.id] ?? []}
                  dictationTakes={evo.dictationTakes ?? null}
                  settled={uploadsDoneFor.has(evo.id) || uploadsSettled(evo.createdAt, listedAt)}
                  listingKnown={audiosKnown}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
