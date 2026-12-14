import { sql } from 'drizzle-orm'
import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { organizations } from './organizations'
import { studies } from './studies'
import { subjects } from './subjects'

/**
 * subject_attributes — sexo, mes/año de nacimiento y rama de procedimientos de un sujeto (migración 0037).
 * De SOLO AGREGAR: una corrección es una fila nueva y la vigente es la última del sujeto. Cada dato va en su
 * columna cifrada; NULL = «no cargado», nunca «no». Los carga una persona (docs/decisions/datos-paciente-filtro-procedimientos.md).
 */
export const subjectAttributes = pgTable(
  'subject_attributes',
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
    sexEncrypted: text('sex_encrypted'),
    birthMonthEncrypted: text('birth_month_encrypted'),
    /** Rama de procedimientos; lo carga la parte B2 cuando el protocolo define las ramas. Vacía hasta entonces. */
    armEncrypted: text('arm_encrypted'),
    recordedBy: text('recorded_by').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (table) => ({
    orgStudySubjectIdx: index('subject_attributes_org_study_subject_idx').on(table.organizationId, table.studyId, table.subjectId, table.recordedAt),
  }),
)

export type SubjectAttributesRow = typeof subjectAttributes.$inferSelect
