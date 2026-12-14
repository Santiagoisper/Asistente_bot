'use client'

/**
 * Dictado de la evolución (docs/decisions/consulta-dictada.md).
 *
 * Graba (con pausa) o recibe un audio, lo transcribe en este equipo y le entrega
 * el borrador a la pantalla, que lo pone en el cuadro de la evolución: hay un solo
 * cuadro de texto y un solo botón de guardar. Este panel no guarda nada: muestra
 * los controles, la grabación para volver a escucharla y los avisos del borrador.
 * La guía para dictar la ubica la pantalla, al lado de todo el formulario. La grabación sale del equipo recién cuando la persona guarda (D14).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { buildDictationDraft, DICTATION_BLOCKS, dictatedSegments, type DictatedSegment, type DictationDraft } from '@ichtys/clinical'
import { prepareAudio, TARGET_SAMPLE_RATE } from '../../lib/dictation/audio'
import {
  DICTATION_AUDIO_MAX_BYTES,
  DICTATION_AUDIO_RETENTION_DAYS,
  DICTATION_MODEL,
  DICTATION_MODEL_REVISION,
  DICTATION_RECORDING_BITS_PER_SECOND,
  type TranscriberEvent,
} from '../../lib/dictation/protocol'
import { takesNotice } from '../../lib/dictation/takes'
import { useMicLevel } from '../../lib/dictation/use-mic-level'
import { pickRecordingMimeType, recordingBudget, takeLimitNotice } from '../../lib/dictation/recording'
import { canDecodeRecordedFormat } from '../../lib/dictation/recording-probe'
import { DictationThread } from './dictation-thread'
import {
  createPhoneMicLink,
  fetchPhoneAudioPayload,
  getPhoneLinkStatus,
  PHONE_POLL_INTERVAL_MS,
  PHONE_POLL_MAX_ATTEMPTS,
  PHONE_POLL_MAX_CONSECUTIVE_ERRORS,
  PhoneMicError,
  remainingSecondsUntil,
  revokePhoneLink,
} from './phone-mic-client'
import { PhoneMicPanel, type PhoneMicPhase } from './phone-mic-panel'
import { RecordingNotice } from './recording-notice'
import { RecordButton } from './record-button'

export interface DictationSource {
  kind: 'dictation'
  durationSec: number
  model: string
  modelRevision: string
  corrections: number
  missingBlocks: number
  /**
   * El código del sujeto que la persona confirmó en el aviso, antes de grabar o de subir el
   * audio (D23). El servidor lo compara con el sujeto donde se guarda la evolución.
   */
  confirmedSubjectCode?: string
  /** Cómo quedó armado el borrador: por apartados nombrados o en texto corrido. */
  layout: 'blocks' | 'narrative'
  /** Frases que el transcriptor repitió en bucle y se dejaron una sola vez. */
  repetitions: number
}

/** La grabación de la que salió el borrador. Se sube recién cuando la persona guarda la evolución. */
export interface DictationRecording {
  blob: Blob
  durationSec: number
  /** Lo que el transcriptor escribió para cada tramo, con su tiempo en la grabación. Vacío: no hay lista. */
  segments: DictatedSegment[]
}

export interface DictationPanelProps {
  /** Código del sujeto en pantalla. El aviso de antes de grabar lo nombra (D23). */
  subjectCode: string
  /** Identificadores del estudio y del sujeto para generar un enlace QR del teléfono. */
  studyId?: string
  subjectId?: string
  /** El borrador está listo: la pantalla lo pone en el cuadro de la evolución. */
  onDraft: (draft: DictationDraft, source: DictationSource, recording: DictationRecording | null) => void
  /** La persona descartó el dictado: la pantalla saca el texto y la grabación. */
  onDiscard: () => void
  /** Cambia cuando la evolución se guardó: el panel vuelve a su estado inicial. */
  resetSignal: number
}

interface PhoneSessionState {
  phase: PhoneMicPhase
  linkId: string | null
  qrUrl: string | null
  expiresAt: string | null
  remainingSec: number
  errorMessage: string | null
}

type Phase = 'idle' | 'recording' | 'paused' | 'preparing' | 'model' | 'transcribing' | 'ready' | 'error'

/** Tope de una grabación: pasado esto se detiene sola y se transcribe lo grabado. */
const MAX_RECORDING_SEC = 20 * 60
/** Segundos sin voz al empezar para avisar que el micrófono no está tomando nada. */
const SILENCE_WARNING_SEC = 4
const SILENCE_LEVEL = 0.06
/** Cada cuánto se le pide un tramo al grabador. Es un pedido: la cuenta de tramos es el tiempo grabado, aproximado. */
const RECORDING_TIMESLICE_MS = 1000

export function DictationPanel({ subjectCode, studyId, subjectId, onDraft, onDiscard, resetSignal }: DictationPanelProps) {
  /**
   * El aviso se acepta una vez por evolución (D23): al guardar o descartar, el dictado
   * siguiente lo vuelve a pedir, porque puede ser de otro sujeto. Se guarda el código que se
   * confirmó y no un sí: si el sujeto en pantalla cambia, lo confirmado para el anterior no vale.
   */
  const [confirmedCode, setConfirmedCode] = useState<string | null>(null)
  const [asking, setAsking] = useState<'record' | 'upload' | 'phone' | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [seconds, setSeconds] = useState(0)
  const [modelPercent, setModelPercent] = useState(0)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [message, setMessage] = useState<string | null>(null)
  const [draft, setDraft] = useState<DictationDraft | null>(null)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [heardVoice, setHeardVoice] = useState(false)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [tooLarge, setTooLarge] = useState(false)
  /** Aviso del tope de la grabación: cuánto queda en esta toma, o que se detuvo sola (D25). */
  const [limitNotice, setLimitNotice] = useState<string | null>(null)
  /** Cuántas tomas lleva este dictado. Desde la segunda, lo dictado se suma a lo que ya está. */
  const [takes, setTakes] = useState(0)
  const [phoneState, setPhoneState] = useState<PhoneSessionState | null>(null)
  const level = useMicLevel(phase === 'recording' ? stream : null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const workerRef = useRef<Worker | null>(null)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const previewRef = useRef<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const confirmedCodeRef = useRef<string | null>(null)
  const phoneAbortRef = useRef<AbortController | null>(null)
  const phonePollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const phoneCountdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const phoneSessionSeqRef = useRef(0)
  const currentCode = subjectCode.trim()
  const confirmed = confirmedCode !== null && confirmedCode === currentCode
  const canUsePhone = Boolean(studyId?.trim() && subjectId?.trim())

  const clearPhoneTimers = useCallback(() => {
    if (phonePollTimerRef.current) clearTimeout(phonePollTimerRef.current)
    phonePollTimerRef.current = null
    if (phoneCountdownTimerRef.current) clearInterval(phoneCountdownTimerRef.current)
    phoneCountdownTimerRef.current = null
    phoneAbortRef.current?.abort()
    phoneAbortRef.current = null
  }, [])

  const stopTimer = () => {
    if (timerRef.current) clearInterval(timerRef.current)
    timerRef.current = null
  }
  const startTimer = () => {
    stopTimer()
    timerRef.current = setInterval(() => setSeconds((value) => value + 1), 1000)
  }
  const setPreview = (blob: Blob | null) => {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current)
    previewRef.current = blob ? URL.createObjectURL(blob) : null
    setPreviewUrl(previewRef.current)
  }

  useEffect(() => {
    return () => {
      stopTimer()
      phoneSessionSeqRef.current += 1
      clearPhoneTimers()
      recorderRef.current?.stream.getTracks().forEach((track) => track.stop())
      workerRef.current?.terminate()
      if (previewRef.current) URL.revokeObjectURL(previewRef.current)
    }
  }, [clearPhoneTimers])

  // Si cambia el sujeto en pantalla, se limpia cualquier enlace QR pendiente del sujeto anterior.
  useEffect(() => {
    phoneSessionSeqRef.current += 1
    clearPhoneTimers()
    setPhoneState(null)
    setAsking(null)
  }, [currentCode, clearPhoneTimers])

  // La evolución se guardó: el panel queda listo para el dictado siguiente.
  useEffect(() => {
    if (resetSignal === 0) return
    phoneSessionSeqRef.current += 1
    clearPhoneTimers()
    setPhoneState(null)
    setDraft(null)
    setPreview(null)
    setTooLarge(false)
    setLimitNotice(null)
    setMessage(null)
    setTakes(0)
    setPhase('idle')
    confirmedCodeRef.current = null
    setConfirmedCode(null)
    setAsking(null)
  }, [resetSignal, clearPhoneTimers])

  // Avisar si pasan unos segundos y todavía no entró voz; tope de duración.
  useEffect(() => {
    if (phase === 'recording' && level > SILENCE_LEVEL) setHeardVoice(true)
  }, [phase, level])
  useEffect(() => {
    if ((phase === 'recording' || phase === 'paused') && seconds >= MAX_RECORDING_SEC) recorderRef.current?.stop()
  }, [phase, seconds])

  const fail = useCallback((reason: string) => {
    setPhase('error')
    setMessage(reason)
  }, [])

  const transcribe = useCallback(
    async (blob: Blob) => {
      setPhase('preparing')
      setMessage(null)
      setDraft(null)
      setPreview(blob)
      let prepared
      try {
        prepared = await prepareAudio(blob)
      } catch {
        fail('No se pudo leer el audio. Probá con otro archivo o grabá de nuevo.')
        return
      }
      if (prepared.segments.length === 0) {
        fail('El audio no tiene voz para transcribir.')
        return
      }
      const durationSec = prepared.durationSec
      // Las posiciones de los tramos se guardan antes de entregar las muestras al transcriptor.
      const speech = prepared.segments.map((segment) => ({ start: segment.start, end: segment.end }))
      setPhase('model')
      if (!workerRef.current) {
        workerRef.current = new Worker(new URL('../../lib/dictation/transcriber.worker.ts', import.meta.url), { type: 'module' })
      }
      const worker = workerRef.current
      worker.onmessage = (event: MessageEvent<TranscriberEvent>) => {
        const data = event.data
        if (data.type === 'model-progress') setModelPercent(data.percent)
        else if (data.type === 'transcribing') {
          setPhase('transcribing')
          setProgress({ done: data.done, total: data.total })
        }
        else if (data.type === 'result') {
          const built = buildDictationDraft(data.text, prepared.weakSegments)
          const fits = blob.size <= DICTATION_AUDIO_MAX_BYTES
          setDraft(built)
          setTooLarge(!fits)
          setPhase('ready')
          setTakes((value) => value + 1)
          onDraft(
            built,
            {
              kind: 'dictation',
              durationSec,
              model: DICTATION_MODEL,
              modelRevision: DICTATION_MODEL_REVISION,
              corrections: built.corrections.length,
              missingBlocks: built.missing.length,
              ...(confirmedCodeRef.current ? { confirmedSubjectCode: confirmedCodeRef.current } : {}),
              layout: built.layout,
              repetitions: built.repetitions.length,
            },
            fits ? { blob, durationSec, segments: dictatedSegments(speech, data.segmentTexts ?? [], TARGET_SAMPLE_RATE) } : null,
          )
        } else fail('No se pudo transcribir en este equipo. El audio no salió de acá; podés escribir la evolución a mano.')
      }
      worker.onerror = () => fail('No se pudo transcribir en este equipo. El audio no salió de acá; podés escribir la evolución a mano.')
      worker.postMessage(
        { type: 'transcribe', samples: prepared.samples, segments: prepared.segments.map((segment) => [segment.start, segment.end]) },
        [prepared.samples.buffer],
      )
    },
    [fail, onDraft],
  )

  async function startRecording() {
    if (phoneState?.linkId && (phoneState.phase === 'waiting' || phoneState.phase === 'receiving') && studyId && subjectId) {
      void revokePhoneLink({ studyId, subjectId, linkId: phoneState.linkId })
    }
    phoneSessionSeqRef.current += 1
    clearPhoneTimers()
    setPhoneState(null)
    setMessage(null)
    try {
      // Se pide un formato que respete la calidad pedida, solo si este equipo lo graba y lo
      // decodifica (D25). La prueba arranca en este mismo toque, a la par del permiso del
      // micrófono: no usa el micrófono y se hace una vez.
      const format = pickRecordingMimeType((type) => MediaRecorder.isTypeSupported(type), canDecodeRecordedFormat)
      const media = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
      })
      const mimeType = await format
      const recorder = new MediaRecorder(media, {
        audioBitsPerSecond: DICTATION_RECORDING_BITS_PER_SECOND,
        ...(mimeType ? { mimeType } : {}),
      })
      const chunks: Blob[] = []
      let bytes = 0
      recorder.ondataavailable = (event) => {
        if (event.data.size === 0) return
        chunks.push(event.data)
        bytes += event.data.size
        // Un tramo por segundo, aproximado: el navegador puede entregarlos irregulares. Alcanza
        // para el aviso de cuánto queda; el corte va por lo que pesa, no por esta cuenta.
        const budget = recordingBudget({
          bytes,
          seconds: chunks.length,
          lastChunkBytes: event.data.size,
          maxBytes: DICTATION_AUDIO_MAX_BYTES,
        })
        setLimitNotice(takeLimitNotice(budget))
        // Antes de pasarse del tope se detiene sola: se transcribe y se guarda lo grabado.
        if (budget.stop && recorder.state !== 'inactive') recorder.stop()
      }
      recorder.onstop = () => {
        media.getTracks().forEach((track) => track.stop())
        setStream(null)
        stopTimer()
        void transcribe(new Blob(chunks, { type: recorder.mimeType }))
      }
      recorderRef.current = recorder
      setLimitNotice(null)
      // Un tramo por segundo, para saber cuánto pesa lo grabado mientras se graba.
      recorder.start(RECORDING_TIMESLICE_MS)
      setStream(media)
      setHeardVoice(false)
      setSeconds(0)
      setPhase('recording')
      startTimer()
    } catch {
      fail('No hay acceso al micrófono. Dale permiso al navegador o subí un audio.')
    }
  }

  function pauseRecording() {
    if (recorderRef.current?.state !== 'recording') return
    recorderRef.current.pause()
    stopTimer()
    setPhase('paused')
  }

  function resumeRecording() {
    if (recorderRef.current?.state !== 'paused') return
    recorderRef.current.resume()
    startTimer()
    setPhase('recording')
  }

  const startPhoneSession = useCallback(async () => {
    const cleanStudyId = studyId?.trim()
    const cleanSubjectId = subjectId?.trim()
    if (!cleanStudyId || !cleanSubjectId) return

    if (phoneState?.linkId && (phoneState.phase === 'waiting' || phoneState.phase === 'receiving')) {
      void revokePhoneLink({ studyId: cleanStudyId, subjectId: cleanSubjectId, linkId: phoneState.linkId })
    }
    const seq = ++phoneSessionSeqRef.current
    clearPhoneTimers()
    const controller = new AbortController()
    phoneAbortRef.current = controller
    setMessage(null)
    setPhoneState({
      phase: 'creating',
      linkId: null,
      qrUrl: null,
      expiresAt: null,
      remainingSec: 0,
      errorMessage: null,
    })

    let link
    try {
      link = await createPhoneMicLink({
        studyId: cleanStudyId,
        subjectId: cleanSubjectId,
        origin: window.location.origin,
        signal: controller.signal,
      })
    } catch (error) {
      if (controller.signal.aborted || phoneSessionSeqRef.current !== seq) return
      clearPhoneTimers()
      setPhoneState({
        phase: 'error',
        linkId: null,
        qrUrl: null,
        expiresAt: null,
        remainingSec: 0,
        errorMessage: error instanceof PhoneMicError ? error.message : 'No se pudo generar el enlace para el teléfono.',
      })
      return
    }

    if (phoneSessionSeqRef.current !== seq) return
    const initialSec = remainingSecondsUntil(link.expiresAt)
    if (initialSec <= 0) {
      clearPhoneTimers()
      setPhoneState({
        phase: 'expired',
        linkId: link.linkId,
        qrUrl: null,
        expiresAt: link.expiresAt,
        remainingSec: 0,
        errorMessage: 'El enlace venció antes de poder usarse. Generá otro código.',
      })
      return
    }

    setPhoneState({
      phase: 'waiting',
      linkId: link.linkId,
      qrUrl: link.qrUrl,
      expiresAt: link.expiresAt,
      remainingSec: initialSec,
      errorMessage: null,
    })

    const stopWithOutcome = (nextPhase: 'expired' | 'revoked' | 'error', errorMessage: string) => {
      if (phoneSessionSeqRef.current !== seq) return
      clearPhoneTimers()
      setPhoneState({
        phase: nextPhase,
        linkId: link.linkId,
        qrUrl: null,
        expiresAt: link.expiresAt,
        remainingSec: 0,
        errorMessage,
      })
    }

    phoneCountdownTimerRef.current = setInterval(() => {
      if (phoneSessionSeqRef.current !== seq) return
      const nextSec = remainingSecondsUntil(link.expiresAt)
      if (nextSec <= 0) {
        let shouldExpire = false
        setPhoneState((prev) => {
          if (!prev || prev.phase !== 'waiting') return prev
          shouldExpire = true
          return {
            phase: 'expired',
            linkId: link.linkId,
            qrUrl: null,
            expiresAt: link.expiresAt,
            remainingSec: 0,
            errorMessage: 'El enlace venció. Generá un código nuevo para usar el teléfono.',
          }
        })
        if (shouldExpire) clearPhoneTimers()
        return
      }
      setPhoneState((prev) => {
        if (!prev || (prev.phase !== 'waiting' && prev.phase !== 'receiving')) return prev
        return { ...prev, remainingSec: nextSec }
      })
    }, 1000)

    const schedulePoll = (attempts: number, consecutiveErrors: number) => {
      if (phoneSessionSeqRef.current !== seq) return
      if (attempts >= PHONE_POLL_MAX_ATTEMPTS) {
        stopWithOutcome('expired', 'Se alcanzó el tiempo máximo de espera. Generá un código nuevo para usar el teléfono.')
        return
      }
      phonePollTimerRef.current = setTimeout(() => {
        void pollOnce(attempts + 1, consecutiveErrors)
      }, PHONE_POLL_INTERVAL_MS)
    }

    const pollOnce = async (attemptNumber: number, consecutiveErrors: number) => {
      if (phoneSessionSeqRef.current !== seq || controller.signal.aborted) return
      if (remainingSecondsUntil(link.expiresAt) <= 0) {
        stopWithOutcome('expired', 'El enlace venció. Generá un código nuevo para usar el teléfono.')
        return
      }

      try {
        const statusRes = await getPhoneLinkStatus({
          studyId: cleanStudyId,
          subjectId: cleanSubjectId,
          linkId: link.linkId,
          signal: controller.signal,
        })
        if (phoneSessionSeqRef.current !== seq || controller.signal.aborted) return

        if (statusRes.status === 'expired') {
          stopWithOutcome('expired', 'El enlace venció. Generá un código nuevo para usar el teléfono.')
          return
        }
        if (statusRes.status === 'revoked') {
          stopWithOutcome('revoked', 'El enlace fue revocado. Generá un código nuevo para usar el teléfono.')
          return
        }
        if (statusRes.status === 'consumed') {
          stopWithOutcome('error', 'Este enlace ya fue utilizado.')
          return
        }
        if (statusRes.status === 'received' && !statusRes.hasPayload) {
          stopWithOutcome('expired', 'El audio del enlace ya no está disponible. Generá un código nuevo.')
          return
        }

        if (statusRes.hasPayload) {
          if (phonePollTimerRef.current) clearTimeout(phonePollTimerRef.current)
          phonePollTimerRef.current = null
          if (phoneCountdownTimerRef.current) clearInterval(phoneCountdownTimerRef.current)
          phoneCountdownTimerRef.current = null
          setPhoneState((prev) => (prev ? { ...prev, phase: 'receiving' } : prev))

          try {
            const blob = await fetchPhoneAudioPayload({
              studyId: cleanStudyId,
              subjectId: cleanSubjectId,
              linkId: link.linkId,
              signal: controller.signal,
            })
            if (phoneSessionSeqRef.current !== seq || controller.signal.aborted) return
            clearPhoneTimers()
            setPhoneState({
              phase: 'ready',
              linkId: link.linkId,
              qrUrl: null,
              expiresAt: link.expiresAt,
              remainingSec: 0,
              errorMessage: null,
            })
            void transcribe(blob)
          } catch (payloadError) {
            if (controller.signal.aborted || phoneSessionSeqRef.current !== seq) return
            if (payloadError instanceof PhoneMicError && payloadError.kind === 'expired') {
              stopWithOutcome('expired', payloadError.message)
            } else {
              stopWithOutcome(
                'error',
                payloadError instanceof PhoneMicError ? payloadError.message : 'No se pudo traer el audio del teléfono.',
              )
            }
          }
          return
        }

        schedulePoll(attemptNumber, 0)
      } catch (pollError) {
        if (controller.signal.aborted || phoneSessionSeqRef.current !== seq) return
        if (pollError instanceof PhoneMicError && (pollError.kind === 'forbidden' || pollError.kind === 'invalid_response')) {
          stopWithOutcome('error', pollError.message)
          return
        }
        const nextErrors = consecutiveErrors + 1
        if (nextErrors >= PHONE_POLL_MAX_CONSECUTIVE_ERRORS) {
          stopWithOutcome(
            'error',
            'Se perdió la conexión al consultar el teléfono. Generá otro código o grabá desde esta computadora.',
          )
          return
        }
        schedulePoll(attemptNumber, nextErrors)
      }
    }

    schedulePoll(0, 0)
  }, [studyId, subjectId, phoneState?.linkId, phoneState?.phase, clearPhoneTimers, transcribe])

  const cancelPhoneSession = useCallback(() => {
    const activeLinkId = phoneState?.linkId
    phoneSessionSeqRef.current += 1
    clearPhoneTimers()
    setPhoneState(null)
    if (activeLinkId && studyId?.trim() && subjectId?.trim()) {
      void revokePhoneLink({ studyId: studyId.trim(), subjectId: subjectId.trim(), linkId: activeLinkId })
    }
  }, [phoneState?.linkId, studyId, subjectId, clearPhoneTimers])

  const closePhonePanel = useCallback(() => {
    phoneSessionSeqRef.current += 1
    clearPhoneTimers()
    setPhoneState(null)
  }, [clearPhoneTimers])

  /** Aceptó el aviso que nombra al sujeto: sigue con lo que había pedido. */
  function acceptNotice() {
    const next = asking
    confirmedCodeRef.current = currentCode
    setConfirmedCode(currentCode)
    setAsking(null)
    if (next === 'record') void startRecording()
    else if (next === 'upload') fileInputRef.current?.click()
    else if (next === 'phone') void startPhoneSession()
  }

  function discard() {
    const activeLinkId = phoneState?.phase === 'waiting' ? phoneState.linkId : null
    phoneSessionSeqRef.current += 1
    clearPhoneTimers()
    setPhoneState(null)
    if (activeLinkId && studyId?.trim() && subjectId?.trim()) {
      void revokePhoneLink({ studyId: studyId.trim(), subjectId: subjectId.trim(), linkId: activeLinkId })
    }
    setDraft(null)
    setPreview(null)
    setTooLarge(false)
    setLimitNotice(null)
    setMessage(null)
    setTakes(0)
    setPhase('idle')
    confirmedCodeRef.current = null
    setConfirmedCode(null)
    setAsking(null)
    onDiscard()
  }

  const busy = phase === 'preparing' || phase === 'model' || phase === 'transcribing'
  const active = phase === 'recording' || phase === 'paused'
  const phoneBusy =
    phoneState !== null &&
    (phoneState.phase === 'creating' || phoneState.phase === 'waiting' || phoneState.phase === 'receiving')
  const titleOf = (id: string): string => DICTATION_BLOCKS.find((block) => block.id === id)?.title ?? id

  return (
    <section className="space-y-3" aria-label="Dictar la evolución">
          {/* El hilo de qué decir, donde se graba: en una tableta la guía completa queda lejos. */}
          {phase === 'idle' || active ? <DictationThread /> : null}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <RecordButton
              state={phase === 'recording' ? 'recording' : phase === 'paused' ? 'paused' : busy ? 'busy' : 'idle'}
              seconds={seconds}
              level={level}
              silent={phase === 'recording' && !heardVoice && seconds >= SILENCE_WARNING_SEC}
              adding={takes > 0}
              onStart={() => {
                if (!confirmed) setAsking('record')
                else void startRecording()
              }}
              onPause={pauseRecording}
              onResume={resumeRecording}
              onStop={() => recorderRef.current?.stop()}
            />
            {active ? null : (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy || !canUsePhone || phoneBusy}
                  onClick={() => {
                    if (!confirmed) setAsking('phone')
                    else void startPhoneSession()
                  }}
                  className="b-btn b-btn-s b-btn-secondary disabled:opacity-40"
                >
                  Usar teléfono
                </button>
                <label className={`b-btn b-btn-s b-btn-secondary cursor-pointer ${busy ? 'pointer-events-none opacity-40' : ''}`}>
                  Subir un audio
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="audio/*,video/mp4,video/webm"
                    className="sr-only"
                    onClick={(event) => {
                      // Sin el aviso aceptado no se abre el selector: primero se confirma el sujeto.
                      // Se mira la referencia y no el estado: al aceptar, el clic programado llega
                      // antes de que la pantalla se vuelva a dibujar.
                      if (confirmedCodeRef.current !== null && confirmedCodeRef.current === currentCode) return
                      event.preventDefault()
                      setAsking('upload')
                    }}
                    onChange={(event) => {
                      const file = event.target.files?.[0]
                      event.target.value = ''
                      if (file) {
                        if (phoneState?.linkId && (phoneState.phase === 'waiting' || phoneState.phase === 'receiving')) {
                          cancelPhoneSession()
                        }
                        void transcribe(file)
                      }
                    }}
                  />
                </label>
              </div>
            )}
          </div>

          {asking && !confirmed ? (
            <RecordingNotice
              subjectCode={subjectCode}
              retentionDays={DICTATION_AUDIO_RETENTION_DAYS}
              action={asking}
              onAccept={acceptNotice}
              onCancel={() => setAsking(null)}
            />
          ) : null}

          {phoneState ? (
            <PhoneMicPanel
              phase={phoneState.phase}
              qrUrl={phoneState.qrUrl}
              remainingSec={phoneState.remainingSec}
              errorMessage={phoneState.errorMessage}
              onCancel={cancelPhoneSession}
              onRetry={() => void startPhoneSession()}
              onClose={closePhonePanel}
            />
          ) : null}

          {busy || active ? (
            <p className="text-xs text-alphi-inkmuted" role="status">
              {phase === 'preparing' && 'Preparando el audio…'}
              {phase === 'model' && `Cargando el modelo en este equipo (${modelPercent} %). La primera vez tarda.`}
              {phase === 'transcribing' && `Transcribiendo en este equipo… ${progress.total > 0 ? `(${progress.done + 1} de ${progress.total})` : ''}`}
              {active && 'Podés dictar de corrido o nombrar los apartados. Si te equivocás, decí «corrijo» y el dato bueno.'}
            </p>
          ) : null}
          {limitNotice ? <p className="text-sm font-medium text-alphi-warning" role="status">{limitNotice}</p> : null}
          {message ? <p className="text-sm font-medium text-alphi-danger" role="alert">{message}</p> : null}

          {phase === 'ready' && draft ? (
            <div className="space-y-3 rounded-lg border border-alphi-line bg-alphi-surface p-3">
              <p className="text-sm font-semibold text-alphi-ink">
                El dictado está abajo, en «Evolución clínica». Revisalo, corregí lo que haga falta y tocá «Guardar evolución».
              </p>
              {previewUrl ? (
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-xs font-semibold text-alphi-inkmuted">Tu grabación</span>
                  <audio controls src={previewUrl} className="h-9 max-w-full" />
                </div>
              ) : null}
              <p className="text-xs text-alphi-inkmuted">
                {takesNotice({ takes, tooLarge, retentionDays: DICTATION_AUDIO_RETENTION_DAYS })}
              </p>
              {draft.weakSegments.length > 0 ? (
                <div role="alert" className="rounded-sm border border-alphi-warning/40 bg-alphi-warningsoft px-3 py-2 text-xs text-alphi-warning">
                  <p className="font-semibold">Hay {draft.weakSegments.length} tramo(s) de voz mucho más baja. Podría ser otra persona o parte del dictado. Escuchá la grabación y revisá el texto antes de guardar.</p>
                  <ul className="mt-1 list-disc pl-5">
                    {draft.weakSegments.map((segment, index) => (
                      <li key={index}>Entre {segment.startSec.toFixed(1)} y {segment.endSec.toFixed(1)} segundos ({segment.relativeDb} dB respecto del dictado).</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {draft.repetitions.length > 0 ? (
                <div role="alert" className="rounded-sm border border-alphi-danger/40 bg-alphi-dangersoft px-3 py-2 text-xs text-alphi-danger">
                  <p className="font-semibold">El transcriptor se trabó y repitió una frase. Dejé una sola vez; en ese tramo puede faltar lo que dijiste. Escuchá la grabación y completalo:</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5">
                    {draft.repetitions.map((repetition, index) => (
                      <li key={index}>
                        «{repetition.phrase}» ({repetition.times} veces)
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {draft.vitalsElsewhere.length > 0 ? (
                <div role="alert" className="rounded-sm border border-alphi-danger/40 bg-alphi-dangersoft px-3 py-2 text-xs text-alphi-danger">
                  <p className="font-semibold">
                    Hay cifras de presión o de frecuencia cardíaca fuera de «Signos vitales», en: {draft.vitalsElsewhere.map(titleOf).join(', ')}.
                  </p>
                  <p className="mt-1">No las moví. Si son signos vitales, pasalas a ese apartado antes de guardar.</p>
                </div>
              ) : null}
              {draft.unknownMedications.length > 0 ? (
                <div role="alert" className="rounded-sm border border-alphi-warning/40 bg-alphi-warningsoft px-3 py-2 text-xs text-alphi-warning">
                  <p className="font-semibold">No reconozco estos nombres de medicamento. Revisá cómo están escritos:</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5">
                    {draft.unknownMedications.map((medication) => (
                      <li key={medication.heard}>
                        «{medication.heard}»
                        {medication.alternatives.length > 0 ? (
                          <>
                            {' '}
                            — ¿será {medication.alternatives.map((name, index) => (
                              <span key={name}>
                                {index > 0 ? (index === medication.alternatives.length - 1 ? ' o ' : ', ') : null}
                                <strong>{name}</strong>
                              </span>
                            ))}?
                          </>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1">No cambié el texto: lo corregís vos.</p>
                </div>
              ) : null}
              {draft.doseWarnings.length > 0 ? (
                <div role="alert" className="rounded-sm border border-alphi-warning/40 bg-alphi-warningsoft px-3 py-2 text-xs text-alphi-warning">
                  <p className="font-semibold">Estas dosis se ven fuera de lo habitual. Revisá que el número esté bien escrito:</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5">
                    {draft.doseWarnings.map((warning) => (
                      <li key={`${warning.drug}-${warning.dose}`}>
                        {warning.drug} {warning.dose} (lo habitual por toma: {warning.range[0]} a {warning.range[1]} mg)
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1">Es un margen amplio, no una indicación médica. No cambié el texto.</p>
                </div>
              ) : null}
              {draft.brandMentions.length > 0 ? (
                <div className="rounded-sm border border-alphi-line bg-alphi-band px-3 py-2 text-xs text-alphi-ink">
                  <p className="font-semibold">Nombres comerciales que dictaste:</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5">
                    {draft.brandMentions.map((brand) => (
                      <li key={brand.heard}>
                        {brand.heard} es una marca de {brand.drug}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1">Solo te aviso la droga, para que la historia la tenga clara. No cambié el texto.</p>
                </div>
              ) : null}
              {draft.corrections.length > 0 ? (
                <div className="text-xs">
                  <p className="font-semibold">Correcciones que dictaste ({draft.corrections.length}). Quedó el segundo valor:</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5">
                    {draft.corrections.map((correction, index) => (
                      <li key={index}>
                        <span className="line-through">{correction.original}</span> → <strong>{correction.corrected}</strong>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {draft.missing.length > 0 ? (
                <p className={`text-xs ${draft.layout === 'blocks' ? 'font-semibold text-alphi-warning' : 'text-alphi-inkmuted'}`}>
                  {draft.layout === 'blocks'
                    ? 'No escuché estos apartados (en el texto figuran como «No mencionado»). Si los dictaste, pueden haber quedado dentro del anterior: '
                    : 'Dictaste de corrido: el texto respeta lo que dijiste. No escuché estos apartados, por si alguno corresponde: '}
                  {draft.missing.map(titleOf).join(', ')}.
                </p>
              ) : null}
              <button type="button" onClick={discard} className="b-btn b-btn-s b-btn-secondary">
                Descartar todo y empezar de nuevo
              </button>
            </div>
          ) : null}
    </section>
  )
}
