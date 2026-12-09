import { index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { clinicalEvolutions } from './clinical-evolutions'
import { organizations } from './organizations'
import { studies } from './studies'
import { subjects } from './subjects'

/**
 * Consulta asistida: guardado y aprobación (docs/decisions/consulta-guardado.md). PROTOTIPO.
 *
 * Todo se agrega, nada se modifica ni se borra (como `evolution_voids`): una edición es una
 * revisión nueva encadenada por hash, y la aprobación es una fila que nombra el hash exacto
 * que se aprobó. Lo que dijo cada voz y el texto de cada frase van cifrados; en claro solo
 * quedan identificadores, huellas sha256 de las revisiones y números.
 *
 * NO se guarda la huella de voz (`embedding`) ni la similitud: es un dato biométrico y la
 * decisión legal (Ley 25.326) sigue pendiente. El tipo de lo que se guarda no tiene ese campo.
 */

/** consultas — los tramos etiquetados y los avisos de una consulta, tal como los produjo el servidor. */
export const consultas = pgTable(
  'consultas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    studyId: uuid('study_id').notNull().references(() => studies.id, { onDelete: 'cascade' }),
    subjectId: uuid('subject_id').notNull().references(() => subjects.id, { onDelete: 'cascade' }),
    /** `{ tramos: [{ id, inicioMs, finMs, texto, rol }], avisos: [...] }`, cifrado. */
    contentEncrypted: text('content_encrypted').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    orgSubjectIdx: index('consultas_org_subject_idx').on(table.organizationId, table.subjectId),
  }),
)

/** consulta_revisiones — cadena de revisiones de la nota; cada una cita el hash de la anterior. */
export const consultaRevisiones = pgTable(
  'consulta_revisiones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    studyId: uuid('study_id').notNull().references(() => studies.id, { onDelete: 'cascade' }),
    subjectId: uuid('subject_id').notNull().references(() => subjects.id, { onDelete: 'cascade' }),
    consultaId: uuid('consulta_id').notNull().references(() => consultas.id, { onDelete: 'cascade' }),
    numero: integer('numero').notNull(),
    /** sha256 de la revisión; no permite reconstruir el contenido. */
    hash: text('hash').notNull(),
    /** Hash de la revisión anterior; vacío en la primera. Único por consulta: la cadena no se bifurca. */
    hashPrevio: text('hash_previo').notNull().default(''),
    /** La revisión completa (autor, fecha, frases con sus citas, hashes), cifrada. */
    revisionEncrypted: text('revision_encrypted').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    numeroIdx: uniqueIndex('consulta_revisiones_numero_uniq').on(table.consultaId, table.numero),
    previoIdx: uniqueIndex('consulta_revisiones_previo_uniq').on(table.consultaId, table.hashPrevio),
  }),
)

/** consulta_aprobaciones — una por consulta: quién aprobó, cuándo, qué hash y qué avisos confirmó. */
export const consultaAprobaciones = pgTable(
  'consulta_aprobaciones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    studyId: uuid('study_id').notNull().references(() => studies.id, { onDelete: 'cascade' }),
    subjectId: uuid('subject_id').notNull().references(() => subjects.id, { onDelete: 'cascade' }),
    consultaId: uuid('consulta_id').notNull().references(() => consultas.id, { onDelete: 'cascade' }),
    /** Hash exacto de la revisión aprobada. */
    revisionHash: text('revision_hash').notNull(),
    /** Códigos de aviso confirmados, separados por coma. Lista cerrada. */
    avisosConfirmados: text('avisos_confirmados').notNull().default(''),
    approvedBy: text('approved_by').notNull(),
    approvedAt: timestamp('approved_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * Qué significa este registro de aprobación (insumo de 21 CFR 11.50; no es firma electrónica conforme, R7): código de una lista cerrada que fija el servidor,
     * nunca texto que mande el navegador. Se agregó en la 0030.
     */
    meaning: text('meaning').notNull().default('aprobacion_responsable'),
  },
  (table) => ({
    consultaIdx: uniqueIndex('consulta_aprobaciones_consulta_uniq').on(table.consultaId),
  }),
)

/**
 * consulta_evoluciones — vínculo de una consulta aprobada con la evolución clínica que se creó a
 * partir de ella (docs/decisions/consulta-marco-legal.md). Una sola por consulta y una sola por
 * evolución. Solo ids y el hash de la revisión: el texto vive cifrado en `clinical_evolutions`.
 */
export const consultaEvoluciones = pgTable(
  'consulta_evoluciones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    studyId: uuid('study_id').notNull().references(() => studies.id, { onDelete: 'cascade' }),
    subjectId: uuid('subject_id').notNull().references(() => subjects.id, { onDelete: 'cascade' }),
    consultaId: uuid('consulta_id').notNull().references(() => consultas.id, { onDelete: 'cascade' }),
    evolutionId: uuid('evolution_id').notNull().references(() => clinicalEvolutions.id, { onDelete: 'cascade' }),
    /** Hash de la revisión aprobada de la que salió el texto. */
    revisionHash: text('revision_hash').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    consultaIdx: uniqueIndex('consulta_evoluciones_consulta_uniq').on(table.consultaId),
    evolucionIdx: uniqueIndex('consulta_evoluciones_evolucion_uniq').on(table.evolutionId),
  }),
)

export type Consulta = typeof consultas.$inferSelect
export type ConsultaRevision = typeof consultaRevisiones.$inferSelect
export type ConsultaAprobacion = typeof consultaAprobaciones.$inferSelect
export type ConsultaEvolucion = typeof consultaEvoluciones.$inferSelect
