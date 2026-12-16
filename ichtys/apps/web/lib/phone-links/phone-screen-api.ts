/**
 * Llamadas públicas del teléfono al CONTRATO ÚNICO (rutas 2–4). Solo fetch; sin secretos.
 */

export type PhoneLinkPurpose = 'mic' | 'consent'

export interface PhoneLinkRedeemResponse {
  purpose: PhoneLinkPurpose
  expiresAt: string
  consent?: { text: string; version: string }
}

export type StrokePoint = { x: number; y: number; t: number }

/**
 * Evidencia de ubicación (D26): O una posición, O un motivo de ausencia.
 * El teléfono manda lo que tenga; lo que falta queda «sin dato», jamás «no».
 */
export type PhoneLocationPayload =
  | { latitude: number; longitude: number; accuracyM?: number }
  | { missingReason: 'denied' | 'no_signal' | 'unsupported' }

export type PhoneConsentPayload = {
  accepted: true
  location?: PhoneLocationPayload
  strokes: StrokePoint[][]
  canvas: { w: number; h: number }
}

export class PhoneScreenFetchError extends Error {
  constructor(
    readonly code: string | null,
    readonly status: number,
    message?: string,
    /** Si el servidor dijo cuánto esperar (429), en segundos; si no, no viene. */
    readonly retryAfterSeconds?: number,
  ) {
    super(message ?? code ?? `HTTP ${status}`)
    this.name = 'PhoneScreenFetchError'
  }
}

async function readErrorBody(res: Response): Promise<{ code: string | null; retryAfterSeconds?: number }> {
  const text = await res.text()
  try {
    const json = JSON.parse(text) as { error?: string; retryAfterSeconds?: unknown }
    const code = typeof json.error === 'string' ? json.error : null
    const raw = Number(json.retryAfterSeconds)
    const retryAfterSeconds = Number.isFinite(raw) && raw >= 1 ? Math.ceil(raw) : undefined
    return retryAfterSeconds === undefined ? { code } : { code, retryAfterSeconds }
  } catch {
    return { code: null }
  }
}

export async function fetchPhoneLinkRedeem(token: string, fetchImpl: typeof fetch = fetch): Promise<PhoneLinkRedeemResponse> {
  const url = `/api/phone-links/${encodeURIComponent(token)}`
  let res: Response
  try {
    res = await fetchImpl(url, { method: 'GET', cache: 'no-store' })
  } catch {
    throw new PhoneScreenFetchError('network', 0)
  }
  if (!res.ok) {
    const { code, retryAfterSeconds } = await readErrorBody(res)
    throw new PhoneScreenFetchError(code, res.status, undefined, retryAfterSeconds)
  }
  return (await res.json()) as PhoneLinkRedeemResponse
}

export async function uploadPhoneMicAudio(
  token: string,
  bytes: Blob,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const url = `/api/phone-links/${encodeURIComponent(token)}/audio`
  let res: Response
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': bytes.type || 'application/octet-stream' },
      body: bytes,
    })
  } catch {
    throw new PhoneScreenFetchError('network', 0)
  }
  if (res.status !== 202) {
    const { code, retryAfterSeconds } = await readErrorBody(res)
    throw new PhoneScreenFetchError(code, res.status, undefined, retryAfterSeconds)
  }
}

export async function uploadPhoneConsent(
  token: string,
  payload: PhoneConsentPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const url = `/api/phone-links/${encodeURIComponent(token)}/consent`
  let res: Response
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  } catch {
    throw new PhoneScreenFetchError('network', 0)
  }
  if (res.status !== 202) {
    const { code, retryAfterSeconds } = await readErrorBody(res)
    throw new PhoneScreenFetchError(code, res.status, undefined, retryAfterSeconds)
  }
}

/**
 * Evidencia de ubicación al iniciar la grabación (D26). Best effort por diseño:
 * si falla, el llamador NO debe interrumpir la grabación — este envío nunca
 * bloquea nada. Sí conviene reintentarlo una vez ante un fallo de red.
 */
export async function uploadPhoneLocation(
  token: string,
  payload: PhoneLocationPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const url = `/api/phone-links/${encodeURIComponent(token)}/location`
  let res: Response
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  } catch {
    throw new PhoneScreenFetchError('network', 0)
  }
  if (res.status !== 202) {
    const { code, retryAfterSeconds } = await readErrorBody(res)
    throw new PhoneScreenFetchError(code, res.status, undefined, retryAfterSeconds)
  }
}