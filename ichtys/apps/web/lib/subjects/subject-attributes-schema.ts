import { z } from 'zod'
import { SEX_VALUES } from './subject-attributes-ui'

/**
 * Lo que se puede cargar del sujeto: sexo (lista cerrada), mes/año de nacimiento («AAAA-MM») y la rama de
 * procedimientos del protocolo (D-P3: solo las que cambian qué procedimientos se hacen, nunca la asignación
 * de tratamiento de un estudio ciego). `arm: null` borra una rama mal cargada («vacío = no cargado»). Al menos
 * un campo. Que el mes no sea futuro y que la rama figure en el spec aprobado los comprueba la ruta.
 */
export const recordSubjectAttributesSchema = z
  .object({
    sex: z.enum(SEX_VALUES).optional(),
    birth: z.string().regex(/^\d{4}-\d{2}$/).optional(),
    arm: z.string().trim().min(1).max(200).nullable().optional(),
  })
  .strict()
  .refine((value) => value.sex !== undefined || value.birth !== undefined || value.arm !== undefined)
export type RecordSubjectAttributesInput = z.infer<typeof recordSubjectAttributesSchema>
