import { date, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { organizations } from './organizations'
import { studies } from './studies'

export const delegationKind = ['granted', 'revoked'] as const
export const delegationRole = ['pi', 'sub_i', 'coordinacion', 'otro'] as const
export type DelegationRole = (typeof delegationRole)[number]
/** Tareas delegables: lista cerrada (decisión D3 del plan; «otras» cubre lo demás sin texto libre). */
export const delegationTask = ['visitas', 'consentimiento', 'evolucion', 'medicacion', 'extracciones', 'otras'] as const
export type DelegationTask = (typeof delegationTask)[number]
/** De dónde viene el dato: cargado en Alphi, o espejo del registro de delegaciones del patrocinador. */
export const delegationOrigin = ['alphi', 'espejo_crf'] as const
export type DelegationOrigin = (typeof delegationOrigin)[number]

/**
 * study_delegations — delegaciones del equipo del estudio (migración 0035). De SOLO AGREGAR:
 * revocar es agregar una fila `revoked` con `revokesId`. No autoriza ni bloquea nada por sí sola:
 * orienta la agenda y deja constancia (docs/decisions/delegacion-equipo-estudio.md). Sin datos de
 * pacientes ni texto libre.
 */
export const studyDelegations = pgTable(
  'study_delegations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    studyId: uuid('study_id')
      .notNull()
      .references(() => studies.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: delegationKind }).notNull(),
    /** Identificador de la persona delegada en el proveedor de identidad. */
    userId: text('user_id').notNull(),
    studyRole: text('study_role', { enum: delegationRole }),
    tasks: text('tasks', { enum: delegationTask }).array(),
    validFrom: date('valid_from'),
    validUntil: date('valid_until'),
    origin: text('origin', { enum: delegationOrigin }),
    /** En `revoked`: la delegación `granted` que se da de baja. */
    revokesId: uuid('revokes_id'),
    recordedBy: text('recorded_by').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    orgStudyIdx: index('study_delegations_org_study_idx').on(table.organizationId, table.studyId, table.userId, table.recordedAt),
  }),
)

export type StudyDelegation = typeof studyDelegations.$inferSelect
export type NewStudyDelegation = typeof studyDelegations.$inferInsert
