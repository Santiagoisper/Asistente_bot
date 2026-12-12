import { handleApiError, validateSubjectAccess } from '@ichtys/auth'
import { writeAuditLog } from '../../../../../../../lib/chat/persistence'
import { listSubjectConsents } from '../../../../../../../lib/phone-links/store'
import { decryptClinicalContent } from '../../../../../../../lib/subjects/phi-fields'
import { clinicalRateLimit } from '../../../../../../../lib/security/clinical-rate-limit'

export const runtime = 'nodejs'

type Params = { params: Promise<{ id: string; subjectId: string }> }

const ENDPOINT = '/api/studies/[id]/subjects/[subjectId]/consents'

/**
 * GET — las constancias de lectura y conformidad de un sujeto, para la tarjeta
 * de la cabina (diseño v2: briefs/TELEFONO-QR-CONSTANCIA-DISENO-v2-20261212.md).
 * De la más nueva a la más vieja; solo lectura: la fila es inmutable (migración
 * 0033) y acá no se escribe nada en ella.
 *
 * Qué sale: fecha (receivedAt, y recordedAt si difiere), versión del texto,
 * huella, el texto guardado (la copia que vio el paciente) y el trazo con su
 * lienzo para dibujarlo. El texto y los trazos viajan descifrados hacia el
 * médico de la organización con acceso a este estudio y sujeto — son su
 * contenido de trabajo, no material de paso.
 *
 * La lectura queda registrada (R3, sin transacción: no modifica nada):
 * `consent.viewed`, quién abrió la tarjeta y cuándo. Sin contenido clínico.
 */
export async function GET(_req: Request, { params }: Params): Promise<Response> {
  const { id: routeStudyId, subjectId } = await params
  try {
    const access = await validateSubjectAccess(subjectId, routeStudyId)
    const limited = await clinicalRateLimit('record_read', { orgId: access.orgId, userId: access.userId, studyId: access.study.id, endpoint: ENDPOINT })
    if (limited) return limited

    const rows = await listSubjectConsents({
      orgId: access.orgId,
      studyId: access.study.id,
      subjectId: access.subject.id,
    })
    // Antes de entregar: quién la vio (R3). Si el registro no se puede escribir, no se entrega.
    await writeAuditLog({
      action: 'consent.viewed',
      orgId: access.orgId,
      studyId: access.study.id,
      userId: access.userId,
      resourceType: 'subject_consents',
      resourceId: access.subject.id,
      // Sin contenido clínico: cuántas y de qué versión; nada del texto ni del trazo.
      metadata: { subjectId: access.subject.id, count: rows.length, versions: rows.map((row) => row.consentTextVersion) },
    })

    const answer = rows.map((row) => {
      const strokes = JSON.parse(decryptClinicalContent(row.strokesEncrypted)) as { strokes: unknown; canvas: { w: number; h: number } }
      return {
        id: row.id,
        recordedAt: row.recordedAt.toISOString(),
        receivedAt: row.receivedAt.toISOString(),
        version: row.consentTextVersion,
        textSha256: row.consentTextSha256,
        text: decryptClinicalContent(row.consentTextSnapshotEncrypted),
        strokes: strokes.strokes,
        canvas: strokes.canvas,
      }
    })
    return Response.json({ consents: answer }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    if (err instanceof Error && err.name === 'PhiConfigError') {
      return Response.json({ error: 'phi_encryption_not_configured' }, { status: 503 })
    }
    return handleApiError(err)
  }
}
