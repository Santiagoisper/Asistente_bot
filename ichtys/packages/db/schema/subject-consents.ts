import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { organizations } from './organizations'
import { phoneLinks } from './phone-links'
import { studies } from './studies'
import { subjects } from './subjects'

/**
 * subject_consents — la copia durable de la constancia de lectura y conformidad
 * (diseño v2 aprobado: briefs/TELEFONO-QR-CONSTANCIA-DISENO-v2-20261212.md).
 *
 * El sobre de transporte (phone_link_payloads, D26) se retira una vez y se
 * destruye; esta copia queda para que el médico la vea cuando quiera. Se guarda
 * al RECIBIR la constancia del teléfono, cifrada del lado del servidor con la
 * clave global de @ichtys/crypto (R5): no hay claves por organización ni por
 * estudio, y no es de punta a punta.
 *
 * La fila es INMUTABLE: la migración 0033 pone un disparador que rechaza todo
 * UPDATE, DELETE y TRUNCATE. Si algún día hace falta dejar una constancia sin
 * efecto, se agrega una fila de anulación; la original no se toca (si existe,
 * lo decide Calidad). La app solo hace INSERT y SELECT.
 *
 * Términos (R7): siempre «constancia de lectura y conformidad»; el campo de
 * fecha es `recordedAt` (hora del registro) y `receivedAt` (hora del servidor
 * al recibir la copia; es la que vale si difieren — cuál vale como oficial lo
 * decide Calidad).
 */
export const subjectConsents = pgTable(
  'subject_consents',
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
    /** El enlace QR de origen; varios enlaces pueden existir por sujeto, uno por constancia. */
    phoneLinkId: uuid('phone_link_id')
      .notNull()
      .references(() => phoneLinks.id, { onDelete: 'cascade' }),
    /** Versión del texto que el paciente leyó (anclada al crear el enlace). */
    consentTextVersion: text('consent_text_version').notNull(),
    /** Huella SHA-256 del texto leído; se compara con la anclada al crear el enlace. */
    consentTextSha256: text('consent_text_sha256').notNull(),
    /** Copia exacta del texto que vio el paciente, cifrada con la clave global. */
    consentTextSnapshotEncrypted: text('consent_text_snapshot_encrypted').notNull(),
    /** El trazo del dedo con su lienzo (JSON { strokes, canvas }), cifrado con la clave global. */
    strokesEncrypted: text('strokes_encrypted').notNull(),
    /** Huella SHA-256 del paquete cifrado tal como se guardó en el sobre de transporte. */
    payloadSha256: text('payload_sha256').notNull(),
    /** Hora del registro (la que lleva el sobre). */
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
    /** Hora del servidor al recibir la copia durable; es la que vale si difieren. */
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
  },
  (table) => ({
    /** Listar las constancias de un sujeto, de la más nueva a la más vieja. */
    orgSubjectIdx: index('subject_consents_org_subject_idx').on(table.organizationId, table.subjectId),
  }),
)

export type SubjectConsent = typeof subjectConsents.$inferSelect
export type NewSubjectConsent = typeof subjectConsents.$inferInsert
