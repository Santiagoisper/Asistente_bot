import { date, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { agendaItems } from './agenda'
import { organizations } from './organizations'
import { studies } from './studies'
import { subjects } from './subjects'

export const subjectVisitKind = ['completed', 'voided'] as const
export type SubjectVisitKind = (typeof subjectVisitKind)[number]

/**
 * subject_visits — registro de visitas del paciente (Visitas, fase 2). Qué visita del
 * cronograma del protocolo hizo cada sujeto, con fecha y quién lo registró.
 *
 * Es de SOLO AGREGAR (migración 0034: disparadores contra UPDATE, DELETE y TRUNCATE). Para
 * deshacer un registro se agrega una fila `voided` con `voidsId` apuntando a la original y un
 * motivo cifrado; la original no se toca. Una visita cuenta como realizada si tiene una fila
 * `completed` que ninguna `voided` anula. La regla «una visita no se repite» la aplica la app
 * en una transacción.
 *
 * `visitName` es el nombre de la visita en el cronograma («V2»); `visitOrder` es su posición al
 * registrar, solo para mostrar (el cronograma puede cambiar de versión). El motivo es texto libre
 * cifrado con la clave global de @ichtys/crypto y no debe llevar datos del paciente.
 */
export const subjectVisits = pgTable(
  'subject_visits',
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
    kind: text('kind', { enum: subjectVisitKind }).notNull(),
    visitName: text('visit_name').notNull(),
    visitOrder: integer('visit_order'),
    /** Día en que se hizo la visita (solo en `completed`). */
    occurredOn: date('occurred_on'),
    /** Turno de la agenda desde el que se registró, si fue así. */
    agendaItemId: uuid('agenda_item_id').references(() => agendaItems.id, { onDelete: 'set null' }),
    /** En `voided`: el registro `completed` que se anula. */
    voidsId: uuid('voids_id'),
    reasonEncrypted: text('reason_encrypted'),
    recordedBy: text('recorded_by').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    orgSubjectIdx: index('subject_visits_org_subject_idx').on(table.organizationId, table.subjectId, table.recordedAt),
  }),
)

export type SubjectVisit = typeof subjectVisits.$inferSelect
export type NewSubjectVisit = typeof subjectVisits.$inferInsert
