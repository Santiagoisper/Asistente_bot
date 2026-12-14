import { z } from 'zod'
import { SEX_VALUES } from './subject-attributes-ui'

/**
 * Lo que se puede cargar del sujeto: sexo (lista cerrada) y mes/año de nacimiento («AAAA-MM»). Al menos uno.
 * Que el mes no sea futuro depende del día de hoy en la zona del centro: lo comprueba la ruta.
 * La rama de procedimientos todavía no se carga (llega con la regla estructurada, parte B2).
 */
export const recordSubjectAttributesSchema = z
  .object({
    sex: z.enum(SEX_VALUES).optional(),
    birth: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  })
  .strict()
  .refine((value) => value.sex !== undefined || value.birth !== undefined)
export type RecordSubjectAttributesInput = z.infer<typeof recordSubjectAttributesSchema>
