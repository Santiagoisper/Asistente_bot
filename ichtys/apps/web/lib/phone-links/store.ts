import { and, db, eq, phoneLinkPayloads, phoneLinks, type PhoneLink, type PhoneLinkPayload } from '@ichtys/db'
import type { DbTransaction } from '../audit/audited-write'

/**
 * El store de los enlaces de teléfono: TODO dentro de la transacción que
 * recibe (R3: el dato y su registro van juntos) y TODO con alcance.
 *
 * Dos caminos de acceso, a propósito:
 * - El TELÉFONO entra por el token: `byTokenHash` no filtra por organización
 *   porque el token ES la llave — conocerlo equivale a estar autorizado, y el
 *   hash se busca con índice único. Lo que responde la ruta pública es
 *   propósito y vencimiento, nada más.
 * - LA COMPUTADORA entra por sesión de médico: `scoped` exige organización,
 *   estudio Y sujeto, los tres tomados del acceso validado. Un linkId ajeno
 *   es indistinguible de uno inexistente (404): ni confirmar que existe.
 *
 * Los sobres (phone_link_payloads) siempre se alcanzan a través de su enlace:
 * la organización del enlace es la de todo el recorrido.
 */

/** Alcance de una operación de médico: los tres tomados del acceso validado, nunca de la URL suelta. */
export interface PhoneLinkScope {
  orgId: string
  studyId: string
  subjectId: string
}

export interface NewLinkInput {
  purpose: 'mic' | 'consent'
  tokenHash: string
  expiresAt: Date
  consentTextSha256?: string | null
  consentVersion?: string | null
  createdBy: string
}

/** Crea el enlace. El token en claro NUNCA llega acá: solo su hash. */
export async function insertPhoneLink(tx: DbTransaction, scope: PhoneLinkScope, input: NewLinkInput): Promise<PhoneLink> {
  const [created] = await tx
    .insert(phoneLinks)
    .values({
      organizationId: scope.orgId,
      studyId: scope.studyId,
      subjectId: scope.subjectId,
      purpose: input.purpose,
      tokenHash: input.tokenHash,
      status: 'pending',
      consentTextSha256: input.consentTextSha256 ?? null,
      consentVersion: input.consentVersion ?? null,
      createdBy: input.createdBy,
      expiresAt: input.expiresAt,
    })
    .returning()
  if (!created) throw new Error('phone_link_insert_failed')
  return created
}

/** El enlace de un token, con bloqueo de fila: los chequeos y la escritura no se pisan entre procesos. */
export async function findPhoneLinkByTokenHash(tx: DbTransaction, tokenHash: string): Promise<PhoneLink | null> {
  const [found] = await tx.select().from(phoneLinks).where(eq(phoneLinks.tokenHash, tokenHash)).for('update')
  return found ?? null
}

/**
 * Mirada rápida sin transacción ni bloqueo, para decidir si vale la pena
 * leer el cuerpo de un envío: un token muerto se corta antes de leer un byte.
 * Solo para eso: quien decide de verdad es la lectura con bloqueo.
 */
export async function peekPhoneLinkByTokenHash(tokenHash: string): Promise<PhoneLink | null> {
  const [found] = await db.select().from(phoneLinks).where(eq(phoneLinks.tokenHash, tokenHash))
  return found ?? null
}

/** El enlace como lo ve la computadora de un médico: organización, estudio y sujeto del acceso, o nada. */
export async function findPhoneLinkScoped(
  tx: DbTransaction,
  scope: PhoneLinkScope,
  linkId: string,
): Promise<PhoneLink | null> {
  const [found] = await tx
    .select()
    .from(phoneLinks)
    .where(
      and(
        eq(phoneLinks.id, linkId),
        eq(phoneLinks.organizationId, scope.orgId),
        eq(phoneLinks.studyId, scope.studyId),
        eq(phoneLinks.subjectId, scope.subjectId),
      ),
    )
    .for('update')
  return found ?? null
}

/** El sobre de un enlace, sin bloqueo (la lectura rápida de la pantalla de estado no lo necesita). */
export async function findPhoneLinkPayload(tx: DbTransaction, linkId: string): Promise<PhoneLinkPayload | null> {
  const [found] = await tx.select().from(phoneLinkPayloads).where(eq(phoneLinkPayloads.linkId, linkId))
  return found ?? null
}

export interface NewPayloadInput {
  linkId: string
  kind: 'mic' | 'consent'
  mime: string
  sizeBytes: number
  contentEncrypted: string
  expiresAt: Date
  now: Date
}

/**
 * Guarda lo que envió el teléfono y marca el enlace como usado. Un solo envío
 * por enlace: el índice único de `link_id` en la base lo garantiza también
 * si la lógica tuviera un hueco.
 */
export async function insertPhoneLinkPayload(tx: DbTransaction, input: NewPayloadInput): Promise<void> {
  await tx.insert(phoneLinkPayloads).values({
    linkId: input.linkId,
    kind: input.kind,
    mime: input.mime,
    sizeBytes: input.sizeBytes,
    contentEncrypted: input.contentEncrypted,
    expiresAt: input.expiresAt,
  })
  await tx
    .update(phoneLinks)
    .set({ status: 'received', usedAt: input.now })
    .where(eq(phoneLinks.id, input.linkId))
}

/**
 * Marca el enlace vencido y destruye el contenido del sobre si quedaba.
 * La fila del enlace queda como constancia del evento; el contenido, jamás.
 */
export async function expirePhoneLink(tx: DbTransaction, link: PhoneLink): Promise<void> {
  await tx.update(phoneLinks).set({ status: 'expired' }).where(eq(phoneLinks.id, link.id))
  await tx.delete(phoneLinkPayloads).where(eq(phoneLinkPayloads.linkId, link.id))
}

/**
 * Retira el sobre: entrega única. El contenido se destruye en el mismo
 * momento en que se entrega (D26: «15 minutos o al ser recibido por la
 * computadora, lo que ocurra primero») y la fila queda con `consumed_at`
 * para responder qué pasó sin responder qué contenía.
 */
export async function consumePhoneLinkPayload(
  tx: DbTransaction,
  payload: PhoneLinkPayload,
  now: Date,
): Promise<void> {
  await tx
    .update(phoneLinkPayloads)
    .set({ contentEncrypted: null, consumedAt: now })
    .where(eq(phoneLinkPayloads.id, payload.id))
  await tx.update(phoneLinks).set({ status: 'consumed' }).where(eq(phoneLinks.id, payload.linkId))
}

/** Revoca el enlace y destruye el contenido del sobre si quedaba. */
export async function revokePhoneLink(tx: DbTransaction, link: PhoneLink): Promise<void> {
  await tx.update(phoneLinks).set({ status: 'revoked' }).where(eq(phoneLinks.id, link.id))
  await tx.delete(phoneLinkPayloads).where(eq(phoneLinkPayloads.linkId, link.id))
}

/** Destruye el sobre sin abrirlo: venció antes de que la computadora lo retirara. */
export async function deletePhoneLinkPayloadByLink(tx: DbTransaction, linkId: string): Promise<void> {
  await tx.delete(phoneLinkPayloads).where(eq(phoneLinkPayloads.linkId, linkId))
}
