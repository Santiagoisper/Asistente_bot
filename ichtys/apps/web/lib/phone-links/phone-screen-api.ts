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

export type PhoneConsentPayload = {
  accepted: true
  strokes: StrokePoint[][]
  canvas: { w: number; h: number }
}

export class PhoneScreenFetchError extends Error {
  constructor(
    readonly code: string | null,
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code ?? `HTTP ${status}`)
    this.name = 'PhoneScreenFetchError'
  }
}

async function readErrorCode(res: Response): Promise<string | null> {
  const text = await res.text()
  try {
    const json = JSON.parse(text) as { error?: string }
    return typeof json.error === 'string' ? json.error : null
  } catch {
    return null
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
    const code = await readErrorCode(res)
    throw new PhoneScreenFetchError(code, res.status)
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
    const code = await readErrorCode(res)
    throw new PhoneScreenFetchError(code, res.status)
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
    const code = await readErrorCode(res)
    throw new PhoneScreenFetchError(code, res.status)
  }
}