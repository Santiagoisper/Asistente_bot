import { delegationOrigin, delegationRole, delegationTask } from '@ichtys/db'
import { z } from 'zod'
import { isDayKey } from '../agenda/agenda-time'

/**
 * Delegaciones del equipo del estudio (docs/decisions/delegacion-equipo-estudio.md). Listas cerradas
 * y fechas: ningún texto libre, así el registro nunca puede llevar datos de pacientes.
 */

const day = z.string().refine(isDayKey)

export const createDelegationSchema = z
  .object({
    userId: z.string().trim().min(1).max(200),
    studyRole: z.enum(delegationRole),
    tasks: z
      .array(z.enum(delegationTask))
      .min(1)
      .max(delegationTask.length)
      .refine((tasks) => new Set(tasks).size === tasks.length),
    validFrom: day,
    validUntil: day.nullable().default(null),
    origin: z.enum(delegationOrigin).default('alphi'),
  })
  .strict()
  .refine((value) => value.validUntil === null || value.validUntil >= value.validFrom, { path: ['validUntil'] })
export type CreateDelegationInput = z.infer<typeof createDelegationSchema>
