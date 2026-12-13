'use client'

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  fetchConversationMessages,
  fetchConversations,
  fetchMessageCitations,
} from './chat-api'
import { ConfidenceBadge } from './confidence-badge'
import { AnswerContent } from './answer-content'
import { EvidenceList } from './evidence-list'
import { AlphiLogo } from '../ui/alphi-logo'
import type { AnswerConfidence, ChatTurn, ConversationListItem, DocumentType, Evidence, MedicalAnnotation, MessageItem, TerminologySuggestion } from './types'

type ChatClientProps = {
  studyId: string
  studyName: string
  protocolNumber: string | null
  initialConversationId?: string | null
  /** Pre-fills the chat input; comes from ?q= when navigating from the Protocol Navigator. */
  initialQuestion?: string | null
}

const SAFE_ERROR_MESSAGE = 'No se pudo completar la operacion. Intenta nuevamente.'

/** Error enviado por el servidor en un frame {type:"error"}: message sanitizado, en español. */
class StreamFrameError extends Error {}

class StreamQuotaExceededError extends Error {}

const SUGGESTED = [
  'Cuales son los criterios de inclusion?',
  'Que medicacion concomitante esta prohibida?',
  'Cuales son las ventanas de visitas del SoA?',
  'Como proceso y envio las muestras de PK?',
  'Cual es el timeline de reporte de un SAE?',
]

// SSE frame types from /api/chat/stream
type StreamStatusFrame     = { type: 'status'; phase: 'searching' | 'generating' | 'writing' }
type StreamStartFrame       = { type: 'start';       conversationId: string; userMessageId: string }
type StreamTokenFrame       = { type: 'token';       text: string }
type StreamDoneFrame        = { type: 'done';        assistantMessageId: string; confidence: AnswerConfidence; evidences: Evidence[]; retrievalCount: number; conversationId: string; terminologySuggestions?: TerminologySuggestion[]; protocolMentionsFound?: boolean }
type StreamAnnotationsFrame = { type: 'annotations'; annotations: MedicalAnnotation[] }
type StreamTitleFrame       = { type: 'title';       conversationId: string; title: string }
type StreamErrorFrame       = { type: 'error'; code?: 'quota_exceeded' | 'llm_timeout' | 'llm_rate_limited' | 'internal_error'; message?: string }
type StreamFrame = StreamStartFrame | StreamTokenFrame | StreamDoneFrame | StreamAnnotationsFrame | StreamTitleFrame | StreamStatusFrame | StreamErrorFrame

function isStartFrame(f: StreamFrame):       f is StreamStartFrame       { return f.type === 'start' }
function isDoneFrame(f: StreamFrame):        f is StreamDoneFrame        { return f.type === 'done' }
function isAnnotationsFrame(f: StreamFrame): f is StreamAnnotationsFrame { return f.type === 'annotations' }
function isTitleFrame(f: StreamFrame):       f is StreamTitleFrame       { return f.type === 'title' }
function isStatusFrame(f: StreamFrame):      f is StreamStatusFrame      { return f.type === 'status' }

function parseFrame(line: string): StreamFrame | null {
  if (!line.startsWith('data: ')) return null
  try {
    return JSON.parse(line.slice(6)) as StreamFrame
  } catch {
    return null
  }
}

export default function ChatClient({
  studyId,
  studyName,
  protocolNumber,
  initialConversationId = null,
  initialQuestion = null,
}: ChatClientProps) {
  const [conversations, setConversations]         = useState<ConversationListItem[]>([])
  const [selectedConvId, setSelectedConvId]       = useState<string | null>(null)
  const [turns, setTurns]                         = useState<ChatTurn[]>([])
  const [question, setQuestion]                   = useState('')
  const [isSending, setIsSending]                 = useState(false)
  const [streamingTurnId, setStreamingTurnId]     = useState<string | null>(null)
  const [isLoadingHistory, setIsLoadingHistory]   = useState(true)
  const [isLoadingMessages, setIsLoadingMessages] = useState(false)
  const [historyError, setHistoryError]           = useState<string | null>(null)
  const [sendError, setSendError]                 = useState<string | null>(null)
  const [highlightIdx, setHighlightIdx]           = useState<number | null>(null)
  const [isWarmingUp, setIsWarmingUp]             = useState(true)
  const [isAlphiReady, setIsAlphiReady]           = useState(false)
  // Alcance de búsqueda: 'all' = todos los documentos; cualquier DocumentType = filtro por tipo.
  const [searchScope, setSearchScope]             = useState<'all' | DocumentType>('all')
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const textareaRef    = useRef<HTMLTextAreaElement>(null)
  /** Evita recargar mensajes del servidor mientras el stream de la 1ª pregunta está activo. */
  const skipHistoryLoadRef = useRef<string | null>(null)

  // Load sidebar conversation list
  useEffect(() => {
    let cancelled = false
    async function load() {
      setIsLoadingHistory(true)
      setHistoryError(null)
      try {
        const loaded = await fetchConversations(studyId)
        if (cancelled) return
        setConversations(loaded)
        if (initialConversationId && loaded.some((c) => c.conversationId === initialConversationId)) {
          setSelectedConvId(initialConversationId)
        } else {
          setSelectedConvId(loaded.at(0)?.conversationId ?? null)
        }
      } catch {
        if (!cancelled) setHistoryError('No se pudo cargar el historial.')
      } finally {
        if (!cancelled) setIsLoadingHistory(false)
      }
    }
    void load()
    return () => { cancelled = true }
  }, [studyId, initialConversationId])

  // Warmup serverless (auth + DB) sin gastar LLM — evita que la 1ª pregunta real falle.
  useEffect(() => {
    let cancelled = false
    async function warm() {
      setIsWarmingUp(true)
      try {
        await fetch(`/api/chat/warmup?studyId=${encodeURIComponent(studyId)}`, {
          cache: 'no-store',
        })
      } catch {
        // non-critical
      } finally {
        if (!cancelled) {
          setIsWarmingUp(false)
          setIsAlphiReady(true)
        }
      }
    }
    void warm()
    return () => { cancelled = true }
  }, [studyId])

  // Load messages when conversation changes
  useEffect(() => {
    let cancelled = false
    if (!selectedConvId) { setTurns([]); return }
    // No pisar el stream optimista de la primera pregunta (race con frame `start`).
    if (streamingTurnId || skipHistoryLoadRef.current === selectedConvId) return
    async function load() {
      setIsLoadingMessages(true)
      try {
        const msgs = await fetchConversationMessages(selectedConvId!)
        const hydrated = await hydrateMessages(msgs)
        if (!cancelled) setTurns(hydrated)
      } catch {
        if (!cancelled) setTurns([])
      } finally {
        if (!cancelled) setIsLoadingMessages(false)
      }
    }
    void load()
    return () => { cancelled = true }
  }, [selectedConvId, streamingTurnId])

  // Auto-scroll to bottom
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [turns, isSending])

  // Pre-fill question from Protocol Navigator "Preguntar a ALPHI" button
  useEffect(() => {
    if (!initialQuestion) return
    setQuestion(initialQuestion)
    // Focus textarea so the user can review before sending
    requestAnimationFrame(() => textareaRef.current?.focus())
  }, [initialQuestion])

  const canSend = useMemo(
    () => question.trim().length > 0 && !isSending && !isWarmingUp,
    [question, isSending, isWarmingUp],
  )

  const handleSubmit = useCallback(async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const q = question.trim()
    if (!q) return

    setIsSending(true)
    setSendError(null)
    setHighlightIdx(null)
    setQuestion('')

    const pendingUserId = `pending-user-${Date.now()}`
    const streamId      = `streaming-${Date.now()}`

    // Optimistically add user bubble + empty assistant bubble
    const pendingUserTurn: ChatTurn = {
      messageId: pendingUserId,
      role: 'user',
      content: q,
      confidence: null,
      evidences: [],
      retrievalCount: null,
    }
    const streamingTurn: ChatTurn = {
      messageId: streamId,
      role: 'assistant',
      content: '',
      confidence: null,
      evidences: [],
      retrievalCount: null,
      streamingPhase: 'searching',
    }
    setTurns((prev) => [...prev, pendingUserTurn, streamingTurn])
    setStreamingTurnId(streamId)

    let resolvedConvId = selectedConvId

    try {
      const response = await fetch('/api/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studyId,
          question: q,
          ...(selectedConvId ? { conversationId: selectedConvId } : {}),
          ...(searchScope !== 'all' ? { documentType: searchScope } : {}),
        }),
      })

      if (!response.ok || !response.body) {
        throw new Error(`HTTP ${response.status}`)
      }

      const reader  = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      // eslint-disable-next-line no-constant-condition
      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })

        // SSE frames are delimited by double newline
        const parts = buffer.split('\n\n')
        buffer = parts.pop() ?? ''

        for (const part of parts) {
          const frame = parseFrame(part.trim())
          if (!frame) continue

          if (isStartFrame(frame)) {
            // Replace pending user turn with real messageId
            resolvedConvId = frame.conversationId
            skipHistoryLoadRef.current = frame.conversationId
            setSelectedConvId(frame.conversationId)
            setTurns((prev) =>
              prev.map((t) => (t.messageId === pendingUserId ? { ...t, messageId: frame.userMessageId } : t))
            )
            setConversations((prev) => upsertConv(prev, studyId, frame.conversationId))

          } else if (frame.type === 'token') {
            // Append token to streaming assistant bubble
            setTurns((prev) =>
              prev.map((t) =>
                t.messageId === streamId
                  ? { ...t, content: t.content + frame.text, streamingPhase: 'writing' }
                  : t
              )
            )

          } else if (isStatusFrame(frame)) {
            setTurns((prev) =>
              prev.map((t) =>
                t.messageId === streamId ? { ...t, streamingPhase: frame.phase } : t
              )
            )

          } else if (isDoneFrame(frame)) {
            // Replace streaming bubble with complete turn
            resolvedConvId = frame.conversationId
            setTurns((prev) =>
              prev.map((t) =>
                t.messageId === streamId
                  ? {
                      messageId: frame.assistantMessageId,
                      role: 'assistant' as const,
                      content: t.content, // already accumulated from tokens
                      confidence: frame.confidence,
                      evidences: frame.confidence === 'insufficient_evidence' ? [] : frame.evidences,
                      retrievalCount: frame.retrievalCount,
                      terminologySuggestions: frame.terminologySuggestions ?? [],
                      protocolMentionsFound: frame.protocolMentionsFound ?? false,
                      streamingPhase: null,
                    }
                  : t
              )
            )

          } else if (isAnnotationsFrame(frame)) {
            // Attach medical annotations to the just-completed assistant turn.
            // At this point streamId has already been replaced with assistantMessageId
            // but we can't know it here — match by role+position (last assistant turn).
            setTurns((prev) => {
              const lastAssistantIdx = prev.map((t) => t.role).lastIndexOf('assistant')
              if (lastAssistantIdx === -1) return prev
              return prev.map((t, i) =>
                i === lastAssistantIdx ? { ...t, annotations: frame.annotations } : t
              )
            })

          } else if (isTitleFrame(frame)) {
            // Update sidebar title for the new conversation in real-time.
            setConversations((prev) =>
              prev.map((c) =>
                c.conversationId === frame.conversationId
                  ? { ...c, title: frame.title }
                  : c
              )
            )

          } else if (frame.type === 'error') {
            if (frame.code === 'quota_exceeded') {
              throw new StreamQuotaExceededError(frame.message ?? SAFE_ERROR_MESSAGE)
            }
            // El message del frame viene sanitizado y en español del servidor
            // (timeout, rate limit, error interno) — se muestra tal cual.
            throw new StreamFrameError(frame.message ?? SAFE_ERROR_MESSAGE)
          }
        }
      }
    } catch (err) {
      setSendError(
        err instanceof StreamQuotaExceededError || err instanceof StreamFrameError
          ? err.message
          : SAFE_ERROR_MESSAGE,
      )
      setTurns((prev) =>
        prev.filter((t) => t.messageId !== pendingUserId && t.messageId !== streamId)
      )
    } finally {
      setIsSending(false)
      setStreamingTurnId(null)
      skipHistoryLoadRef.current = null
      setTimeout(() => textareaRef.current?.focus(), 50)
      void resolvedConvId // prevent unused-var lint warning
    }
  }, [question, studyId, selectedConvId, searchScope])

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter alone → submit. Shift+Enter → new line (default). Cmd/Ctrl+Enter → also submit.
    if (e.key === 'Enter' && !e.shiftKey && canSend) {
      e.preventDefault()
      e.currentTarget.form?.requestSubmit()
    }
  }, [canSend])

  return (
    <div className="flex h-[calc(100dvh-220px)] min-h-0 gap-0 sm:min-h-[560px]">
      {/* Study metadata -- used by tests and screen-readers */}
      <span className="sr-only">Study ID: {studyId}</span>
      {protocolNumber && <span className="sr-only">Protocolo {protocolNumber}</span>}

      {/* Sidebar: conversation list */}
      <aside className="hidden w-56 shrink-0 flex-col border-r border-alphi-line lg:flex">
        <div className="flex items-center justify-between border-b border-alphi-line px-3 py-3">
          <p className="alphi-label">Conversaciones</p>
          <button
            type="button"
            className="alphi-btn-ghost px-2 py-1 text-xs"
            onClick={() => {
              skipHistoryLoadRef.current = null
              setSelectedConvId(null)
              setTurns([])
            }}
          >
            + Nueva
          </button>
        </div>
        <div className="flex-1 overflow-y-auto py-1">
          {isLoadingHistory && <p className="px-3 py-2 text-xs text-alphi-inkmuted">Cargando historial...</p>}
          {historyError && <p className="px-3 py-2 text-xs text-alphi-warning">{historyError}</p>}
          {!isLoadingHistory && conversations.length === 0 && (
            <p className="px-3 py-4 text-center text-xs text-alphi-inkmuted">Sin conversaciones previas</p>
          )}
          {conversations.map((conv) => (
            <button
              key={conv.conversationId}
              type="button"
              onClick={() => setSelectedConvId(conv.conversationId)}
              className={[
                'w-full border-l-2 px-3 py-2.5 text-left transition-all duration-100',
                conv.conversationId === selectedConvId
                  ? 'border-l-alphi-accent bg-alphi-accenttint text-alphi-ink'
                  : 'border-l-transparent text-alphi-inkmuted hover:bg-alphi-band hover:text-alphi-ink',
              ].join(' ')}
            >
              <span className="block truncate text-xs font-semibold">
                {conv.title ?? 'Consulta sin titulo'}
              </span>
              <span className="mt-0.5 block text-[10px] text-alphi-inkmuted">
                {formatDate(conv.updatedAt)}
              </span>
            </button>
          ))}
        </div>
      </aside>

      {/* Main chat area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {isLoadingMessages && (
            <div className="flex items-center gap-2 text-sm text-alphi-inkmuted">
              <TypingDots />
              <span>Cargando mensajes...</span>
            </div>
          )}

          {turns.length === 0 && !isLoadingMessages && !isSending && (
            <EmptyState
              studyName={studyName}
              protocolNumber={protocolNumber}
              isWarmingUp={isWarmingUp}
              isAlphiReady={isAlphiReady}
            />
          )}

          {turns.map((turn) => (
            <ChatMessage
              key={turn.messageId}
              turn={turn}
              isStreaming={turn.messageId === streamingTurnId}
              highlightEvidenceIdx={highlightIdx}
              onFootnoteClick={(idx) => {
                setHighlightIdx(idx)
                setTimeout(() => {
                  document.getElementById(`evidence-${idx}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
                }, 50)
              }}
            />
          ))}

          {/* Show dots only during retrieval phase (isSending but not yet streaming) */}
          {isSending && !streamingTurnId && (
            <div className="flex items-start gap-3">
              <AlphiAvatar />
              <div className="alphi-card flex items-center gap-1.5 px-4 py-3 text-alphi-inkmuted">
                <TypingDots />
                <span className="ml-1 text-xs">Generando respuesta...</span>
              </div>
            </div>
          )}

          {sendError && (
            <div className="rounded-xl border border-alphi-danger/30 bg-alphi-dangersoft px-4 py-3 text-sm text-alphi-danger">
              {sendError}
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Input area */}
        <div className="border-t border-alphi-line bg-alphi-surface px-4 py-3">
          <form onSubmit={handleSubmit}>
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-alphi-inkmuted shrink-0">Buscar en:</span>
              {([
                { value: 'all',                   label: 'Todos' },
                { value: 'protocol',              label: 'Protocolo' },
                { value: 'investigator_brochure', label: 'IB' },
                { value: 'lab_manual',            label: 'Lab Manual' },
                { value: 'pharmacy_manual',       label: 'Farmacia' },
              ] as const).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setSearchScope(opt.value)}
                  aria-pressed={searchScope === opt.value}
                  className={[
                    'rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-all duration-100',
                    searchScope === opt.value
                      ? 'border-alphi-accent/60 bg-alphi-accenttint text-alphi-accent'
                      : 'border-alphi-linestrong bg-alphi-surface text-alphi-inkmuted hover:border-alphi-accent/40 hover:text-alphi-ink',
                  ].join(' ')}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <div className="relative">
              <textarea
                ref={textareaRef}
                rows={2}
                className="alphi-input min-h-[64px] max-h-40 resize-none pr-24"
                placeholder={
                  isWarmingUp
                    ? 'ALPHI se está preparando…'
                    : 'Pregunta sobre criterios, visitas, muestras, medicacion, safety... (Enter para enviar · Shift+Enter nueva línea)'
                }
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={handleKeyDown}
              />
              <button
                type="submit"
                disabled={!canSend}
                className="absolute bottom-2 right-2 alphi-btn-primary px-3 py-1.5 text-xs"
              >
                {isSending ? (
                  <span className="flex items-center gap-1.5">
                    <TypingDots />
                    <span>Enviando</span>
                  </span>
                ) : (
                  <span>Enviar</span>
                )}
              </button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {SUGGESTED.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setQuestion(s)}
                  className="inline-flex items-center gap-1 rounded-full border border-alphi-line bg-alphi-surface px-3 py-1 text-[11px] font-medium text-alphi-inkmuted transition-all duration-100 hover:border-alphi-accent/40 hover:bg-alphi-accenttint hover:text-alphi-ink"
                >
                  {s}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-[10px] text-alphi-inkmuted">
              ALPHI responde solo desde documentos cargados. Verificar siempre con el protocolo original.
            </p>
          </form>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function streamingStatusLabel(phase: ChatTurn['streamingPhase']): string {
  switch (phase) {
    case 'generating':
      return 'generando respuesta...'
    case 'writing':
      return 'escribiendo...'
    case 'searching':
    default:
      return 'buscando en documentos...'
  }
}

function ChatMessage({
  turn,
  isStreaming,
  highlightEvidenceIdx,
  onFootnoteClick,
}: {
  turn: ChatTurn
  isStreaming: boolean
  highlightEvidenceIdx: number | null
  onFootnoteClick: (idx: number) => void
}) {
  if (turn.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[75%] rounded-2xl rounded-tr-md bg-alphi-ink px-4 py-3 text-alphi-onaccent shadow-alphi-card">
          <p className="whitespace-pre-wrap text-[15px] leading-7">{turn.content}</p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex items-start gap-3">
      <AlphiAvatar />
      <div className="min-w-0 flex-1">
        <div className="alphi-card px-4 py-3">
          <div className="mb-2.5 flex items-center gap-2">
            <span className="alphi-label">ALPHI</span>
            {turn.confidence && !isStreaming && <ConfidenceBadge confidence={turn.confidence} />}
            {isStreaming && (
              <span className="inline-flex items-center gap-1 text-[11px] text-alphi-accent">
                <TypingDots />
                <span className="ml-0.5">{streamingStatusLabel(turn.streamingPhase)}</span>
              </span>
            )}
          </div>

          {/* Answer text with streaming cursor */}
          <div className="alphi-answer-text text-alphi-ink">
            {turn.content ? (
              <>
                {isStreaming ? (
                  <p className="whitespace-pre-wrap">{turn.content}</p>
                ) : (
                  <AnswerContent
                    text={turn.content}
                    evidences={turn.evidences}
                    onFootnoteClick={onFootnoteClick}
                  />
                )}
                {isStreaming && (
                  <span
                    className="ml-0.5 inline-block h-4 w-0.5 animate-pulse bg-alphi-accent align-middle"
                    aria-hidden="true"
                  />
                )}
              </>
            ) : (
              isStreaming && (
                <span className="inline-flex items-center gap-1 text-alphi-inkmuted text-xs">
                  <TypingDots />
                  <span className="ml-1">{streamingStatusLabel(turn.streamingPhase)}</span>
                </span>
              )
            )}
          </div>

          {/* Insufficient evidence notice (only after streaming done).
              Se omite cuando hay codificación sugerida: la respuesta de terminología
              SÍ trae información útil, no es un caso de evidencia insuficiente. */}
          {!isStreaming &&
            turn.confidence === 'insufficient_evidence' &&
            (turn.terminologySuggestions?.length ?? 0) === 0 && (
            <div className="mt-3 rounded-lg border border-alphi-warning/30 bg-alphi-warningsoft px-3 py-2 text-sm text-alphi-warning">
              {(turn.retrievalCount ?? 0) === 0
                ? 'No encontré fragmentos relevantes en los documentos indexados para esa pregunta.'
                : 'Fragmentos encontrados pero no alcanzaron el umbral de relevancia. Intenta una pregunta mas especifica.'}
            </div>
          )}

          {/* Terminology result card — codificación sugerida (SNOMED-CT / LOINC) */}
          {!isStreaming && (turn.terminologySuggestions?.length ?? 0) > 0 && (
            <TerminologyResultCard
              suggestions={turn.terminologySuggestions ?? []}
              protocolMentionsFound={turn.protocolMentionsFound ?? false}
            />
          )}

          {/* Evidence cards (only after streaming done) */}
          {!isStreaming && turn.evidences.length > 0 && (
            <EvidenceList evidences={turn.evidences} highlightIndex={highlightEvidenceIdx} />
          )}

          {/* Medical annotation chips (SNOMED-CT + LOINC) */}
          {!isStreaming && turn.annotations && turn.annotations.length > 0 && (
            <MedicalAnnotationChips annotations={turn.annotations} />
          )}
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Medical annotation chips
// ---------------------------------------------------------------------------

const MAX_CHIPS_VISIBLE = 6

const SNOMED_BROWSER = 'https://browser.ihtsdotools.org/?perspective=full&conceptId1='
const LOINC_URL      = 'https://loinc.org/'

function chipUrl(ann: MedicalAnnotation): string {
  return ann.system === 'SNOMED-CT'
    ? `${SNOMED_BROWSER}${ann.code}&edition=MAIN`
    : `${LOINC_URL}${ann.code}/`
}

function MedicalChip({ ann }: { ann: MedicalAnnotation }) {
  const isSnomed = ann.system === 'SNOMED-CT'
  return (
    <a
      href={chipUrl(ann)}
      target="_blank"
      rel="noopener noreferrer"
      title={`${ann.system} · ${ann.code}\n${ann.display}`}
      className={[
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-medium',
        'transition-all duration-100 no-underline',
        isSnomed
          ? 'border-alphi-accent/30 bg-alphi-accenttint text-alphi-accent hover:border-alphi-accent/60 hover:bg-alphi-accenttint'
          : 'border-alphi-inkmuted/30 bg-alphi-band text-alphi-inkmuted hover:border-alphi-inkmuted/60 hover:bg-alphi-band',
      ].join(' ')}
    >
      <span
        className={[
          'inline-block rounded-xs px-1 py-px text-[8px] font-bold uppercase tracking-wide',
          isSnomed ? 'bg-alphi-accent/20 text-alphi-accent' : 'bg-alphi-band text-alphi-inkmuted',
        ].join(' ')}
      >
        {isSnomed ? 'SCT' : 'LOINC'}
      </span>
      <span className="max-w-[140px] truncate">{ann.term}</span>
      <span className="opacity-50">{ann.code}</span>
    </a>
  )
}

function MedicalAnnotationChips({ annotations }: { annotations: MedicalAnnotation[] }) {
  const [expanded, setExpanded] = useState(false)

  // Deduplicate by code — same code may appear multiple times from different surface forms
  const deduped = annotations.filter(
    (ann, idx, arr) => arr.findIndex((a) => a.code === ann.code) === idx,
  )

  const visible = expanded ? deduped : deduped.slice(0, MAX_CHIPS_VISIBLE)
  const overflow = deduped.length - MAX_CHIPS_VISIBLE

  return (
    <div className="mt-3 border-t border-alphi-line/50 pt-2.5">
      <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-alphi-inkmuted">
        Terminología clínica
      </p>
      <div className="flex flex-wrap gap-1.5">
        {visible.map((ann) => (
          <MedicalChip key={`${ann.system}:${ann.code}`} ann={ann} />
        ))}
        {!expanded && overflow > 0 && (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="inline-flex items-center rounded-full border border-alphi-line px-2.5 py-0.5 text-[10px] font-medium text-alphi-inkmuted transition-all hover:border-alphi-accent/40 hover:text-alphi-ink"
          >
            +{overflow} más
          </button>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Terminology result card — codificación sugerida (SNOMED-CT / LOINC)
// ---------------------------------------------------------------------------

function suggestionUrl(s: TerminologySuggestion): string {
  return s.system === 'SNOMED-CT'
    ? `${SNOMED_BROWSER}${s.code}&edition=MAIN`
    : `${LOINC_URL}${s.code}/`
}

const TERMINOLOGY_DISCLAIMER =
  'Estos códigos no provienen del protocolo. Son una sugerencia de terminología clínica estándar para los conceptos mencionados.'

function TerminologyResultCard({
  suggestions,
  protocolMentionsFound,
}: {
  suggestions: TerminologySuggestion[]
  protocolMentionsFound: boolean
}) {
  const deduped = suggestions.filter(
    (s, idx, arr) => arr.findIndex((o) => o.system === s.system && o.code === s.code) === idx,
  )

  return (
    <div className="mt-3 rounded-lg border border-alphi-accent/30 bg-alphi-accenttint p-3">
      <div className="mb-2 flex items-center gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-alphi-accent">
          Codificación sugerida
        </p>
        <span className="inline-flex items-center rounded-full border border-alphi-accent/40 bg-alphi-accenttint px-2 py-0.5 text-[10px] font-medium text-alphi-accent">
          Sugerencia externa
        </span>
      </div>

      {!protocolMentionsFound && (
        <p className="mb-2 text-sm text-alphi-inkmuted">
          El protocolo no incluye códigos de terminología clínica para este concepto.
        </p>
      )}

      <ul className="flex flex-col gap-2">
        {deduped.map((s) => {
          const isSnomed = s.system === 'SNOMED-CT'
          return (
            <li
              key={`${s.system}:${s.code}`}
              className="flex items-center justify-between gap-3 rounded-md border border-alphi-line/60 bg-alphi-surface px-3 py-2"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-alphi-ink">{s.display}</p>
                <p className="text-xs text-alphi-inkmuted">{s.term}</p>
              </div>
              <a
                href={suggestionUrl(s)}
                target="_blank"
                rel="noopener noreferrer"
                title={`Abrir ${s.system} ${s.code}`}
                className={[
                  'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium no-underline transition-all duration-100',
                  isSnomed
                    ? 'border-alphi-accent/30 bg-alphi-accenttint text-alphi-accent hover:border-alphi-accent/60 hover:bg-alphi-accenttint'
                    : 'border-alphi-inkmuted/30 bg-alphi-band text-alphi-inkmuted hover:border-alphi-inkmuted/60 hover:bg-alphi-band',
                ].join(' ')}
              >
                <span className="text-[10px] font-bold uppercase tracking-wide">
                  {isSnomed ? 'SCT' : 'LOINC'}
                </span>
                <span>{s.code}</span>
              </a>
            </li>
          )
        })}
      </ul>

      <p className="mt-2 text-xs italic text-alphi-inkmuted">{TERMINOLOGY_DISCLAIMER}</p>
    </div>
  )
}

function EmptyState({
  studyName,
  protocolNumber,
  isWarmingUp,
  isAlphiReady,
}: {
  studyName: string
  protocolNumber: string | null
  isWarmingUp: boolean
  isAlphiReady: boolean
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center py-12 text-center">
      <AlphiLogo variant="icon" height={48} />
      {isWarmingUp ? (
        <>
          <h2 className="mt-4 text-lg font-bold text-alphi-ink">Hola, soy ALPHI</h2>
          <p className="mt-2 flex items-center justify-center gap-2 text-sm text-alphi-inkmuted">
            <TypingDots />
            <span>Preparando el entorno del estudio…</span>
          </p>
        </>
      ) : (
        <>
          <h2 className="mt-4 text-lg font-bold text-alphi-ink">Hola, soy ALPHI</h2>
          <p className="mt-1 max-w-sm text-sm text-alphi-inkmuted">
            {isAlphiReady ? 'Listo para consultar. ' : ''}
            Preguntá sobre <strong>{studyName}</strong>
            {protocolNumber ? ` (${protocolNumber})` : ''}.
            Cada respuesta viene con cita exacta del documento fuente.
          </p>
        </>
      )}
      <div className="mt-6 grid max-w-md grid-cols-1 gap-2 sm:grid-cols-2">
        {[
          'Criterios de inclusion y exclusion',
          'Ventanas de visitas del SoA',
          'Medicacion concomitante prohibida',
          'Procesamiento de muestras PK',
          'Timeline de reporte de SAE/SUSAR',
          'Instrucciones de visita especifica',
        ].map((item) => (
          <div key={item} className="flex items-center gap-2 rounded-lg border border-alphi-line bg-alphi-surface px-3 py-2 text-left">
            <span className="text-xs text-alphi-inkmuted">{item}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function AlphiAvatar() {
  return (
    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-alphi-ink shadow-alphi-card">
      <AlphiLogo variant="icon" height={20} theme="white" />
    </div>
  )
}

function TypingDots() {
  return (
    <span className="inline-flex items-center gap-0.5 text-alphi-accent">
      <span className="alphi-typing-dot" />
      <span className="alphi-typing-dot" />
      <span className="alphi-typing-dot" />
    </span>
  )
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function hydrateMessages(messages: MessageItem[]): Promise<ChatTurn[]> {
  return Promise.all(
    messages.map(async (msg): Promise<ChatTurn> => {
      if (msg.role === 'user') {
        return {
          messageId: msg.messageId,
          role: 'user',
          content: msg.content,
          confidence: null,
          evidences: [],
          retrievalCount: null,
          createdAt: msg.createdAt,
        }
      }
      let evidences: Evidence[] = []
      try { evidences = await fetchMessageCitations(msg.messageId) } catch { evidences = [] }
      return {
        messageId: msg.messageId,
        role: 'assistant',
        content: msg.content,
        confidence: msg.confidence,
        evidences,
        retrievalCount: null,
        createdAt: msg.createdAt,
      }
    }),
  )
}

function upsertConv(convs: ConversationListItem[], studyId: string, convId: string): ConversationListItem[] {
  if (convs.some((c) => c.conversationId === convId)) return convs
  const now = new Date().toISOString()
  return [{ conversationId: convId, studyId, title: null, createdAt: now, updatedAt: now }, ...convs]
}

function formatDate(value: string): string {
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  return d.toLocaleDateString('es', { year: 'numeric', month: 'short', day: '2-digit' })
}

// Named exports required by chat-ui.test.tsx
export function ChatMessageList({ turns }: { turns: ChatTurn[] }) {
  return (
    <div className="space-y-4">
      {turns.map((t) => (
        <ChatMessage key={t.messageId} turn={t} isStreaming={false} highlightEvidenceIdx={null} onFootnoteClick={() => {}} />
      ))}
    </div>
  )
}

export function ChatTransientStatus({ isSending, sendError }: { isSending: boolean; sendError: string | null }) {
  return (
    <div>
      {isSending && (
        <div className="flex items-center gap-2 text-sm text-alphi-inkmuted">
          <TypingDots />
          <span>Generando respuesta...</span>
        </div>
      )}
      {sendError && (
        <p className="rounded-xl border border-alphi-danger/30 bg-alphi-dangersoft p-3 text-sm text-alphi-danger">{sendError}</p>
      )}
    </div>
  )
}
