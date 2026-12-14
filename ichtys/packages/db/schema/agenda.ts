import { index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { agendaItemKind, agendaItemStatus, agendaOverrideReason } from './enums'
import { organizations } from './organizations'
import { studies } from './studies'
import { subjects } from './subjects'

/**
 * agenda_items — turnos del sitio: visitas de un sujeto, extracciones,
 * llamados, monitoreos. El nombre del turno ("Visita 3") es texto libre: se guarda cifrado en
 * `title_encrypted`, igual que las notas (decisión del 15/11/2026). `title` queda solo para leer
 * los turnos anteriores a esa decisión; el código ya no escribe ahí. El sujeto es
 * opcional porque un monitoreo no es de un sujeto.
 */
export const agendaItems = pgTable(
  'agenda_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    studyId: uuid('study_id')
      .notNull()
      .references(() => studies.id, { onDelete: 'cascade' }),
    subjectId: uuid('subject_id').references(() => subjects.id, { onDelete: 'cascade' }),
    /** Heredada: solo lectura de turnos anteriores al 15/11/2026. Nada escribe acá. */
    title: text('title'),
    titleEncrypted: text('title_encrypted'),
    kind: text('kind', { enum: agendaItemKind }).notNull().default('visit'),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    durationMinutes: integer('duration_minutes').notNull().default(30),
    status: text('status', { enum: agendaItemStatus }).notNull().default('scheduled'),
    notesEncrypted: text('notes_encrypted'),
    /** Quién atiende el turno (identificador de Clerk). Null: turno sin médico asignado (0036). */
    assignedUserId: text('assigned_user_id'),
    /** Solo si se asignó a alguien sin delegación vigente para visitas: el motivo, de una lista cerrada. */
    assignedOverrideReason: text('assigned_override_reason', { enum: agendaOverrideReason }),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    orgStartIdx: index('agenda_items_org_start_idx').on(table.organizationId, table.startsAt),
    subjectStartIdx: index('agenda_items_subject_start_idx').on(table.subjectId, table.startsAt),
    assignedIdx: index('agenda_items_assigned_idx').on(table.organizationId, table.studyId, table.assignedUserId, table.startsAt),
  }),
)

export type AgendaItem = typeof agendaItems.$inferSelect
export type NewAgendaItem = typeof agendaItems.$inferInsert
