import { z } from 'zod'

/**
 * Cliente para usar el teléfono como micrófono vía QR (brief TELEFONO-QR-20261211).
 * Valida las respuestas del contrato con Zod y garantiza que el enlace nunca salga
 * hacia un origen externo.
 */

export const PHONE_POLL_INTERVAL_MS = 2_000
/** 15 minutos a razón de una consulta cada 2 segundos. */
export const PHONE_POLL_MAX_ATTEMPTS = 450
export const PHONE_POLL_MAX_CONSECUTIVE_ERRORS = 5

export const PhoneLinkStatusSchema = z.enum(['pending', 'received', 'consumed', 'expired', 'revoked'])
export type PhoneLinkStatus = z.infer<typeof PhoneLinkStatusSchema>

const CreatePhoneLinkResponseSchema = z.object({
  linkId: z.string().min(1),
  url: z.string().min(1),
  expiresAt: z.string().min(1),
})

const PhoneLinkStatusResponseSchema = z.object({
  status: PhoneLinkStatusSchema,
  hasPayload: z.boolean(),
})

export interface PhoneMicLink {
  linkId: string
  url: string
  qrUrl: string
  expiresAt: string
}

export interface PhoneLinkStatusResponse {
  status: PhoneLinkStatus
  hasPayload: boolean
}

export type PhoneMicErrorKind =
  | 'rate_limit'
  | 'forbidden'
  | 'expired'
  | 'revoked'
  | 'consumed'
  | 'empty_audio'
  | 'invalid_response'
  | 'network'

export class PhoneMicError extends Error {
  readonly kind: PhoneMicErrorKind

  constructor(kind: PhoneMicErrorKind, message: string) {
    super(message)
    this.name = 'PhoneMicError'
    this.kind = kind
  }
}

/**
 * Resuelve la URL del enlace contra el origen actual y bloquea cualquier destino externo
 * o esquema distinto de http/https.
 */
export function resolvePhoneLinkUrl(rawUrl: string, origin: string): string {
  let parsed: URL
  let base: URL
  try {
    base = new URL(origin)
    parsed = new URL(rawUrl, base)
  } catch {
    throw new PhoneMicError('invalid_response', 'El servidor devolvió un enlace inválido.')
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.origin !== base.origin) {
    throw new PhoneMicError('invalid_response', 'El servidor devolvió un enlace fuera de este sitio.')
  }
  if (!/^\/m\/[A-Za-z0-9_-]+$/.test(parsed.pathname) || parsed.search || parsed.hash) {
    throw new PhoneMicError('invalid_response', 'El servidor devolvió una ruta de enlace inválida.')
  }
  return parsed.toString()
}

export function remainingSecondsUntil(expiresAt: string, nowMs: number = Date.now()): number {
  const expiresMs = Date.parse(expiresAt)
  if (!Number.isFinite(expiresMs)) return 0
  return Math.max(0, Math.ceil((expiresMs - nowMs) / 1000))
}

export function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds))
  const minutes = Math.floor(clamped / 60)
  const seconds = clamped % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

function phoneLinksBasePath(studyId: string, subjectId: string): string {
  return `/api/studies/${encodeURIComponent(studyId)}/subjects/${encodeURIComponent(subjectId)}/phone-links`
}

export async function createPhoneMicLink(params: {
  studyId: string
  subjectId: string
  origin: string
  /** Qué se le pide al teléfono: hablar (`mic`, default) o leer y marcar conformidad (`consent`). */
  purpose?: 'mic' | 'consent'
  fetchImpl?: typeof fetch
  signal?: AbortSignal
}): Promise<PhoneMicLink> {
  const send = params.fetchImpl ?? fetch
  let res: Response
  try {
    res = await send(phoneLinksBasePath(params.studyId, params.subjectId), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ purpose: params.purpose ?? 'mic' }),
      signal: params.signal,
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new PhoneMicError('network', 'No se pudo conectar para generar el código QR.')
  }

  if (res.status === 429) {
    throw new PhoneMicError('rate_limit', 'Hiciste muchos pedidos seguidos. Esperá unos segundos y volvé a intentar.')
  }
  if (res.status === 401 || res.status === 403) {
    throw new PhoneMicError('forbidden', 'No tenés permiso para pedir un enlace en este sujeto.')
  }
  if (!res.ok) {
    throw new PhoneMicError('network', 'No se pudo generar el enlace para el teléfono.')
  }

  let json: unknown
  try {
    json = await res.json()
  } catch {
    throw new PhoneMicError('invalid_response', 'El servidor devolvió una respuesta inválida al crear el enlace.')
  }

  const parsed = CreatePhoneLinkResponseSchema.safeParse(json)
  if (!parsed.success) {
    throw new PhoneMicError('invalid_response', 'El servidor devolvió datos incompletos para el enlace.')
  }

  const qrUrl = resolvePhoneLinkUrl(parsed.data.url, params.origin)
  return {
    linkId: parsed.data.linkId,
    url: parsed.data.url,
    qrUrl,
    expiresAt: parsed.data.expiresAt,
  }
}

export async function getPhoneLinkStatus(params: {
  studyId: string
  subjectId: string
  linkId: string
  fetchImpl?: typeof fetch
  signal?: AbortSignal
}): Promise<PhoneLinkStatusResponse> {
  const send = params.fetchImpl ?? fetch
  const url = `${phoneLinksBasePath(params.studyId, params.subjectId)}/${encodeURIComponent(params.linkId)}`
  let res: Response
  try {
    res = await send(url, { method: 'GET', signal: params.signal })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new PhoneMicError('network', 'No se pudo consultar el estado del teléfono.')
  }

  if (res.status === 410) {
    return { status: 'expired', hasPayload: false }
  }
  if (res.status === 401 || res.status === 403) {
    throw new PhoneMicError('forbidden', 'No tenés permiso para consultar este enlace.')
  }
  if (!res.ok) {
    throw new PhoneMicError('network', 'No se pudo consultar el estado del enlace.')
  }

  let json: unknown
  try {
    json = await res.json()
  } catch {
    throw new PhoneMicError('invalid_response', 'El estado del enlace llegó con formato inválido.')
  }

  const parsed = PhoneLinkStatusResponseSchema.safeParse(json)
  if (!parsed.success) {
    throw new PhoneMicError('invalid_response', 'El estado del enlace llegó incompleto.')
  }

  return parsed.data
}

export async function fetchPhoneAudioPayload(params: {
  studyId: string
  subjectId: string
  linkId: string
  fetchImpl?: typeof fetch
  signal?: AbortSignal
}): Promise<Blob> {
  const send = params.fetchImpl ?? fetch
  const url = `${phoneLinksBasePath(params.studyId, params.subjectId)}/${encodeURIComponent(params.linkId)}/payload`
  let res: Response
  try {
    res = await send(url, { method: 'GET', signal: params.signal })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new PhoneMicError('network', 'No se pudo traer el audio del teléfono.')
  }

  if (res.status === 410) {
    throw new PhoneMicError('expired', 'El enlace venció antes de traer el audio.')
  }
  if (res.status === 409) {
    throw new PhoneMicError('consumed', 'El audio de este enlace ya fue retirado.')
  }
  if (res.status === 401 || res.status === 403) {
    throw new PhoneMicError('forbidden', 'No tenés permiso para traer el audio de este enlace.')
  }
  if (!res.ok) {
    throw new PhoneMicError('network', 'No se pudo traer el audio del teléfono.')
  }

  const buffer = await res.arrayBuffer()
  if (buffer.byteLength === 0) {
    throw new PhoneMicError('empty_audio', 'El audio del teléfono llegó vacío.')
  }

  const contentType = res.headers.get('content-type')?.split(';')[0]?.trim()
  const mime = contentType && contentType.length > 0 ? contentType : 'audio/webm'
  return new Blob([buffer], { type: mime })
}

export async function revokePhoneLink(params: {
  studyId: string
  subjectId: string
  linkId: string
  fetchImpl?: typeof fetch
}): Promise<void> {
  const send = params.fetchImpl ?? fetch
  const url = `${phoneLinksBasePath(params.studyId, params.subjectId)}/${encodeURIComponent(params.linkId)}`
  try {
    await send(url, { method: 'DELETE' })
  } catch {
    // Limpieza best-effort al cancelar o descartar.
  }
}
