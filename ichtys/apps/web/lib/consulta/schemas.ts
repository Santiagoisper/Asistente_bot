import { z } from 'zod'

/**
 * Lo único que el navegador puede mandar al guardar y al aprobar. Todo `.strict()` a propósito:
 * un campo de más (por ejemplo `tramos`, `rol`, `autor` o `fecha`) no se ignora, se rechaza.
 * Los tramos y sus roles los fija el servidor; quien aprueba y la hora, también.
 */
const MAX_FRASES = 200
const MAX_TEXTO = 5000
const MAX_CITAS = 50

const hash = z.string().regex(/^[0-9a-f]{64}$/)
const fraseSchema = z
  .object({
    id: z.string().min(1).max(40),
    texto: z.string().max(MAX_TEXTO),
    tramos: z.array(z.string().min(1).max(100)).max(MAX_CITAS),
  })
  .strict()

export const guardarRevisionInput = z
  .object({
    /** Hash de la revisión que la persona estaba editando. */
    baseHash: hash,
    frases: z.array(fraseSchema).max(MAX_FRASES),
  })
  .strict()

export const aprobarConsultaInput = z
  .object({
    /** Hash de la revisión que la persona vio al aprobar. */
    revisionHash: hash,
    /** Avisos que la persona reconoció en pantalla. Lista cerrada. */
    confirmados: z.array(z.enum(['huella_debil', 'sin_tramos', 'sin_voz_de_paciente'])).max(3),
  })
  .strict()
