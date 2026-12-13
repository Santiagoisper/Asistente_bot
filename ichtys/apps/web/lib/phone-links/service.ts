import { eq, phoneLinks, type PhoneLink, type PhoneLinkPayload } from '@ichtys/db'
import type { DbTransaction } from '../audit/audited-write'
import { insertAuditLog } from '../audit/audited-write'
import { encryptClinicalContent } from '../subjects/phi-fields'
import { currentConsentText, consentTextSha256, resolveConsentText } from './consent-text'
import {
  deletePhoneLinkPayloadByLink,
  expirePhoneLink,
  findPhoneLinkByTokenHash,
  findPhoneLinkScoped,
  type PhoneLinkScope,
} from './store'

/**
 * La orquestación de un enlace de teléfono: qué puede pasarle a cada paso y
 * con qué causa exacta se rechaza (L-003). Quien llama ve SIEMPRE un
 * `PhoneLinkError` con su código; el texto en pantalla sale de la ruta.
 *
 * Dos reglas de la casa que acá se vuelven forma:
 *
 * - R3: el vencimiento perezoso (marcar un enlace vencido al tocarlo por
 *   primera vez) escribe Y registra dentro de la misma transacción, y el
 *   rechazo vuelve como resultado sin deshacerla: la fila queda vencida
 *   aunque el teléfono reciba un 410.
 * - El alcance de las rutas de médico (organización, estudio, sujeto) viene
 *   del acceso validado; un linkId ajeno es como uno inexistente.
 *
 * Este módulo nunca abre transacciones: trabaja dentro de la que recibe.
 */

/** Un rechazo con su código (para el cuerpo de la respuesta) y su estado HTTP. */
export class PhoneLinkError extends Error {
  constructor(
    readonly code: PhoneLinkErrorCode,
    readonly status: number,
  ) {
    super(code)
    this.name = 'PhoneLinkError'
  }
}

export type PhoneLinkErrorCode =
  | 'link_not_found'
  | 'link_expired'
  | 'link_revoked'
  | 'link_already_used'
  | 'purpose_mismatch'
  | 'already_uploaded'
  | 'consent_text_changed'
  | 'payload_not_found'
  | 'payload_consumed'
  | 'payload_expired'
  | 'link_consumed'

/** Quién queda registrado en la auditoría cuando el teléfono actúa sin cuenta. */
export const PHONE_ACTOR = 'phone:no-account'

/**
 * Vence el enlace: destruye el contenido del sobre si quedaba, marca la fila y
 * registra el vencimiento, todo en la transacción de quien llama. La fila del
 * enlace queda como constancia del evento; el contenido, jamás.
 */
export async function expirePhoneLinkWithAudit(tx: DbTransaction, link: PhoneLink, actor: string): Promise<void> {
  await expirePhoneLink(tx, link)
  await insertAuditLog(tx, {
    action: 'phone_link.expire',
    orgId: link.organizationId,
    studyId: link.studyId,
    userId: actor,
    resourceType: 'phone_link',
    resourceId: link.id,
    metadata: { purpose: link.purpose, reason: 'link_expired' },
  })
}

export interface LoadOptions {
  /** Quién queda registrado si el toque vence el enlace. */
  actor: string
  /** Con qué se rechaza un enlace que ya recibió su envío: al abrirlo, 410; al querer enviar otra vez, 409. */
  usedRejection?: { code: PhoneLinkErrorCode; status: number }
}

/**
 * El enlace de un token, con bloqueo de fila: los chequeos y la escritura de
 * dos procesos no se pisan. Rechaza (en este orden) lo que no existe, lo
 * revocado, lo vencido (marcándolo ahora si recién vence) y lo ya usado.
 */
export async function loadPhoneLinkByToken(tx: DbTransaction, tokenHash: string, now: Date, options: LoadOptions): Promise<PhoneLink> {
  const link = await findPhoneLinkByTokenHash(tx, tokenHash)
  if (!link) throw new PhoneLinkError('link_not_found', 404)
  if (link.status === 'revoked') throw new PhoneLinkError('link_revoked', 410)
  if (link.status === 'expired') throw new PhoneLinkError('link_expired', 410)
  if (link.status === 'received' || link.status === 'consumed') {
    const used = options.usedRejection ?? { code: 'link_already_used' as const, status: 410 }
    throw new PhoneLinkError(used.code, used.status)
  }
  if (link.expiresAt.getTime() <= now.getTime()) {
    await expirePhoneLinkWithAudit(tx, link, options.actor)
    throw new PhoneLinkError('link_expired', 410)
  }
  return link
}

/**
 * El enlace como lo ve un médico: el alcance viene del acceso validado, así
 * que un linkId de otra organización, estudio o sujeto es como uno
 * inexistente. Vence de forma perezosa igual que el teléfono: el polling de
 * la computadora es la limpieza de los sobres que nadie retiró.
 */
export async function loadPhoneLinkScoped(tx: DbTransaction, scope: PhoneLinkScope, linkId: string, now: Date, options: LoadOptions): Promise<PhoneLink> {
  const link = await findPhoneLinkScoped(tx, scope, linkId)
  if (!link) throw new PhoneLinkError('link_not_found', 404)
  if (link.status === 'revoked') throw new PhoneLinkError('link_revoked', 410)
  if (link.status === 'expired') throw new PhoneLinkError('link_expired', 410)
  if (link.expiresAt.getTime() <= now.getTime()) {
    await expirePhoneLinkWithAudit(tx, link, options.actor)
    throw new PhoneLinkError('link_expired', 410)
  }
  return link
}

/**
 * Vence un enlace cuyo sobre llegó pero la computadora nunca lo retiró: el
 * contenido se destruye (D26: 15 minutos o al ser recibido, lo que ocurra
 * primero), la fila del enlace queda vencida y todo queda registrado, en la
 * transacción de quien llama.
 */
export async function expirePayloadWithAudit(tx: DbTransaction, link: PhoneLink, actor: string): Promise<void> {
  await deletePhoneLinkPayloadByLink(tx, link.id)
  await tx.update(phoneLinks).set({ status: 'expired' }).where(eq(phoneLinks.id, link.id))
  await insertAuditLog(tx, {
    action: 'phone_link.expire',
    orgId: link.organizationId,
    studyId: link.studyId,
    userId: actor,
    resourceType: 'phone_link',
    resourceId: link.id,
    metadata: { purpose: link.purpose, reason: 'payload_expired' },
  })
}

/**
 * La vida de un enlace: minutos desde su creación (D26). Configurable con
 * PHONE_LINK_TTL_MINUTES (1 a 60); el default es el corto del brief: 15.
 */
export function phoneLinkTtlMinutes(): number {
  const parsed = Number.parseInt(process.env.PHONE_LINK_TTL_MINUTES ?? '', 10)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 60) return 15
  return parsed
}

export function phoneLinkExpiry(from: Date): Date {
  return new Date(from.getTime() + phoneLinkTtlMinutes() * 60 * 1000)
}

/** La vida de un sobre: nunca más de 15 minutos desde el envío, y nunca más allá de su enlace. */
export function phonePayloadExpiry(from: Date, linkExpiresAt: Date): Date {
  const fromUpload = new Date(from.getTime() + 15 * 60 * 1000)
  return fromUpload.getTime() < linkExpiresAt.getTime() ? fromUpload : linkExpiresAt
}

/**
 * El registro de la constancia, cifrado (R5): el texto tal como se mostró, su
 * huella, la versión, el trazo del dedo y cuándo. Si el texto del servidor ya
 * no coincide con la huella anclada al crear el enlace, el envío se rechaza:
 * la conformidad marcada sobre OTRO texto no vale como constancia de este.
 */
export function buildConsentRecord(
  link: PhoneLink,
  accepted: true,
  strokes: ReadonlyArray<ReadonlyArray<{ x: number; y: number; t: number }>>,
  canvas: { w: number; h: number },
  recordedAt: Date,
): { contentEncrypted: string; sizeBytes: number; text: string } {
  const shown = resolveConsentText(link.consentVersion)
  if (!shown || consentTextSha256(shown.text) !== link.consentTextSha256) {
    throw new PhoneLinkError('consent_text_changed', 409)
  }
  const record = JSON.stringify({
    text: shown.text,
    version: shown.version,
    textSha256: link.consentTextSha256,
    accepted,
    strokes,
    canvas,
    recordedAt: recordedAt.toISOString(),
  })
  // `text` en claro para la copia durable (subject_consents): la ruta la cifra aparte.
  return { contentEncrypted: encryptClinicalContent(record), sizeBytes: record.length, text: shown.text }
}

/** El audio del teléfono: en base64 dentro del sobre cifrado (los bytes crudos no son texto UTF-8). */
export function buildAudioEnvelope(bytes: Uint8Array): { contentEncrypted: string; sizeBytes: number } {
  const base64 = Buffer.from(bytes).toString('base64')
  return { contentEncrypted: encryptClinicalContent(base64), sizeBytes: bytes.byteLength }
}

/** El texto de la constancia vigente con su huella: lo que se ancla al crear el enlace. */
export function consentTextForNewLink(): { version: string; text: string; textSha256: string } {
  return currentConsentText()
}

/** Un sobre que se envió, no se retiró y ya venció. La fila y su contenido se destruyen al tocarlo. */
export function isPayloadExpired(payload: PhoneLinkPayload, now: Date): boolean {
  return payload.consumedAt === null && payload.expiresAt.getTime() <= now.getTime()
}
