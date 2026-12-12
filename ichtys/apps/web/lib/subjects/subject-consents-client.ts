import { z } from 'zod'

/**
 * Cliente de la tarjeta de constancias de la cabina (diseño v2:
 * briefs/TELEFONO-QR-CONSTANCIA-DISENO-v2-20261212.md). Solo la lista de solo
 * lectura; el botón del QR usa el cliente del enlace (phone-mic-client).
 */

export const ConsentStrokePointSchema = z.object({ x: z.number(), y: z.number(), t: z.number() })

const SubjectConsentSchema = z.object({
  id: z.string().min(1),
  recordedAt: z.string().min(1),
  receivedAt: z.string().min(1),
  version: z.string().min(1),
  textSha256: z.string().min(1),
  text: z.string(),
  strokes: z.array(z.array(ConsentStrokePointSchema)),
  canvas: z.object({ w: z.number(), h: z.number() }),
})

const SubjectConsentsResponseSchema = z.object({ consents: z.array(SubjectConsentSchema) })

export type SubjectConsentView = z.infer<typeof SubjectConsentSchema>

export type SubjectConsentsErrorKind = 'forbidden' | 'invalid_response' | 'network'

export class SubjectConsentsError extends Error {
  readonly kind: SubjectConsentsErrorKind

  constructor(kind: SubjectConsentsErrorKind, message: string) {
    super(message)
    this.name = 'SubjectConsentsError'
    this.kind = kind
  }
}

export function subjectConsentsErrorMessage(kind: SubjectConsentsErrorKind): string {
  if (kind === 'forbidden') return 'No tenés permiso para ver las constancias de este sujeto.'
  return 'No se pudieron traer las constancias. Probá de nuevo.'
}

export async function fetchSubjectConsents(params: {
  studyId: string
  subjectId: string
  fetchImpl?: typeof fetch
  signal?: AbortSignal
}): Promise<SubjectConsentView[]> {
  const send = params.fetchImpl ?? fetch
  const url = `/api/studies/${encodeURIComponent(params.studyId)}/subjects/${encodeURIComponent(params.subjectId)}/consents`
  let res: Response
  try {
    res = await send(url, { method: 'GET', signal: params.signal })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new SubjectConsentsError('network', 'No se pudo conectar para traer las constancias.')
  }
  if (res.status === 401 || res.status === 403) {
    throw new SubjectConsentsError('forbidden', 'No tenés permiso para ver las constancias de este sujeto.')
  }
  if (!res.ok) {
    throw new SubjectConsentsError('network', 'No se pudieron traer las constancias.')
  }
  let json: unknown
  try {
    json = await res.json()
  } catch {
    throw new SubjectConsentsError('invalid_response', 'Las constancias llegaron con formato inválido.')
  }
  const parsed = SubjectConsentsResponseSchema.safeParse(json)
  if (!parsed.success) {
    throw new SubjectConsentsError('invalid_response', 'Las constancias llegaron incompletas.')
  }
  return parsed.data.consents
}
