import { index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { organizations } from './organizations'
import { phoneLinkPurpose, phoneLinkStatus } from './enums'
import { studies } from './studies'
import { subjects } from './subjects'

/**
 * phone_links — el enlace de un teléfono con la computadora del consultorio
 * (docs/decisions/telefono-como-microfono-y-consentimiento.md, D26).
 *
 * La persona del teléfono (el paciente) NO tiene cuenta: el token del QR es su única
 * llave. Por eso en la base vive SOLO el hash SHA-256 del token; el token en claro
 * viaja una única vez, en la respuesta de quien crea el enlace. Un enlace tiene un
 * solo propósito (`mic` o `consent`), un solo sujeto y un solo estudio, y vence en
 * minutos (ver PHONE_LINK_TTL_MINUTES).
 *
 * Ciclo de `status`:
 * - `pending`: creado, esperando al teléfono.
 * - `received`: el teléfono envió su carga (audio o constancia); `used_at` queda
 *   marcado — el token ya no sirve para otra cosa.
 * - `consumed`: la computadora retiró la carga; una sola vez.
 * - `expired`: venció sin uso, o su carga no se retiró a tiempo. Se marca de forma
 *   perezosa al tocarlo cualquier ruta; la fila queda como constancia del evento.
 * - `revoked`: quien lo creó lo canceló.
 *
 * `consent_text_sha256` y `consent_version` se fijan al crear un enlace de
 * constancia: lo que el paciente vio queda anclado a una versión, y el envío se
 * rechaza si el texto ya no coincide con esa huella.
 *
 * El contenido (audio, constancia) NO vive acá: vive cifrado en `phone_link_payloads`
 * y vence solo (ver esa tabla).
 */
export const phoneLinks = pgTable(
  'phone_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    studyId: uuid('study_id')
      .notNull()
      .references(() => studies.id, { onDelete: 'cascade' }),
    subjectId: uuid('subject_id')
      .notNull()
      .references(() => subjects.id, { onDelete: 'cascade' }),
    /** Qué se le pide al teléfono: hablar (`mic`) o leer y marcar conformidad (`consent`). */
    purpose: text('purpose', { enum: phoneLinkPurpose }).notNull(),
    /** SHA-256 del token en claro, en hex. El token en claro nunca se guarda. */
    tokenHash: text('token_hash').notNull(),
    /** Estado del enlace; ver el ciclo en el comentario de la tabla. */
    status: text('status', { enum: phoneLinkStatus }).notNull().default('pending'),
    /** Huella del texto de la constancia que se mostró; solo en enlaces `consent`. */
    consentTextSha256: text('consent_text_sha256'),
    /** Versión del texto de la constancia que se mostró; solo en enlaces `consent`. */
    consentVersion: text('consent_version'),
    /** Identificador de Clerk de quien creó el enlace (sesión del médico). */
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Cuándo deja de servir el token: minutos después de crearlo (D26). */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Cuándo el teléfono usó el token por única vez; null hasta entonces. */
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (table) => ({
    /** El hash es la llave del teléfono: único y con índice para buscarlo sin barrer. */
    tokenHashUniq: uniqueIndex('phone_links_token_hash_uniq').on(table.tokenHash),
    orgSubjectIdx: index('phone_links_org_subject_idx').on(table.organizationId, table.subjectId),
    /** Para marcar vencidos y saber qué limpiar sin tocar el resto. */
    expiresIdx: index('phone_links_expires_idx').on(table.expiresAt),
  }),
)

/**
 * phone_link_payloads — lo que envió el teléfono, cifrado con @ichtys/crypto
 * (R5) y con vencimiento corto (D26): la computadora lo retira en el momento o
 * se pierde. No es un archivo de historia clínica: es un sobre que pasa de la
 * mano del teléfono a la de quien dicta, y se destruye al retirarlo o al vencer.
 *
 * - Un solo envío por enlace: `link_id` es único en esta tabla.
 * - `consumed_at` se marca al retirar la carga (una sola vez); la fila con el
 *   contenido cifrado se borra al vencer sin retirar.
 * - `size_bytes` es el tamaño del contenido en claro, antes de cifrar.
 */
export const phoneLinkPayloads = pgTable(
  'phone_link_payloads',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** El enlace al que pertenece; único: un envío por enlace. */
    linkId: uuid('link_id')
      .notNull()
      .references(() => phoneLinks.id, { onDelete: 'cascade' }),
    /** Qué lleva el sobre: audio del micrófono o constancia de lectura. */
    kind: text('kind', { enum: phoneLinkPurpose }).notNull(),
    mime: text('mime').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    /**
     * Contenido cifrado (audio en base64, o la constancia en JSON); nunca en
     * claro. Null después de retirarlo: el contenido se destruye en el mismo
     * momento en que se entrega, y la fila queda para responder qué pasó
     * (igual que `dictation_audios.purged_at`).
     */
    contentEncrypted: text('content_encrypted'),
    /** Vence solo: minutos después del envío, y nunca después que su enlace. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Cuándo lo retiró la computadora; null hasta entonces. */
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
  },
  (table) => ({
    /** Un envío por enlace: el token sirvió una vez y no vuelve a servir. */
    linkUniq: uniqueIndex('phone_link_payloads_link_id_uniq').on(table.linkId),
    expiresIdx: index('phone_link_payloads_expires_idx').on(table.expiresAt),
  }),
)

export type PhoneLink = typeof phoneLinks.$inferSelect
export type NewPhoneLink = typeof phoneLinks.$inferInsert
export type PhoneLinkPayload = typeof phoneLinkPayloads.$inferSelect
export type NewPhoneLinkPayload = typeof phoneLinkPayloads.$inferInsert
