import { pgTable, uuid, text, timestamp, check } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { organizations } from './organizations'
import { studies } from './studies'
import { subjects } from './subjects'
import { phoneLinks } from './phone-links'

/**
 * location_evidence — evidencia de presencialidad (ubicación como evidencia, NUNCA bloqueo).
 *
 * Se toma en dos momentos: al dar la constancia de conformidad (paciente) y al iniciar la
 * grabación del dictado (médico). La comparación entre ambas (haversine + umbral) vive en
 * apps/web/lib/phone-links/presence.ts y se computa al consultar: acá solo se registra el hecho.
 *
 * Tres estados honestos: o hay posición (latitud, longitud y precisión, cifradas con sufijo
 * _encrypted, regla R5), o hay motivo de ausencia ('denied' | 'no_signal' | 'unsupported') —
 * jamás un «no presencial». La hora es la del servidor que recibe (taken_at), no la del
 * dispositivo. En claro solo identificadores, el momento (lista cerrada) y el motivo (lista
 * cerrada).
 */
export const locationEvidence = pgTable(
  'location_evidence',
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
    /** Momento de la toma, de lista cerrada: 'consent' (paciente) | 'recording' (médico). */
    moment: text('moment', { enum: ['consent', 'recording'] }).notNull(),
    /** Enlace desde el que se tomó; null si la fila se registra por otra vía en el futuro. */
    linkId: uuid('link_id').references(() => phoneLinks.id, { onDelete: 'set null' }),
    latitudeEncrypted: text('latitude_encrypted'),
    longitudeEncrypted: text('longitude_encrypted'),
    /** Precisión reportada por el navegador, en metros. */
    accuracyMEncrypted: text('accuracy_m_encrypted'),
    /** Por qué no hay posición, de lista cerrada; null cuando la posición existe. */
    missingReason: text('missing_reason', { enum: ['denied', 'no_signal', 'unsupported'] }),
    /** Hora del servidor al registrar la evidencia (no la del teléfono). */
    takenAt: timestamp('taken_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Tres estados: fila con posición O fila con motivo. Nunca ambas, jamás ninguna.
    check('location_evidence_position_or_reason', sql`(${table.latitudeEncrypted} IS NOT NULL AND ${table.longitudeEncrypted} IS NOT NULL) OR ${table.missingReason} IS NOT NULL`),
  ],
)

export type LocationEvidenceRow = typeof locationEvidence.$inferSelect
export type NewLocationEvidenceRow = typeof locationEvidence.$inferInsert
