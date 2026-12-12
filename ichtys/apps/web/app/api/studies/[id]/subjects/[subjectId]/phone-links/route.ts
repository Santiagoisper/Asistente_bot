import { handleApiError, validateSubjectAccess } from '@ichtys/auth'
import { auditedWrite, insertAuditLog } from '../../../../../../../lib/audit/audited-write'
import { readJsonBody } from '../../../../../../../lib/api/body-limit'
import { phoneLinkCreateInput } from '../../../../../../../lib/api/input-schemas'
import { zodIssuesForResponse } from '../../../../../../../lib/api/zod-issues'
import { phoneLinkExpiry, consentTextForNewLink } from '../../../../../../../lib/phone-links/service'
import { generatePhoneLinkToken, hashPhoneLinkToken } from '../../../../../../../lib/phone-links/tokens'
import { insertPhoneLink } from '../../../../../../../lib/phone-links/store'
import { clinicalRateLimit } from '../../../../../../../lib/security/clinical-rate-limit'

export const runtime = 'nodejs'

type Params = { params: Promise<{ id: string; subjectId: string }> }

const ENDPOINT = '/api/studies/[id]/subjects/[subjectId]/phone-links'

/**
 * POST — crea el enlace por QR para el teléfono del paciente
 * (docs/decisions/telefono-como-microfono-y-consentimiento.md, D26).
 *
 * El cuerpo solo decide el propósito (`mic` o `consent`); el sujeto y el
 * estudio salen de la ruta y se comprueban con el acceso. El token lo genera
 * el servidor y viaja en claro SOLO en esta respuesta: en la base queda su
 * hash. En un enlace de constancia, se ancla la versión del texto y su
 * huella: lo que el paciente vea queda atado a eso.
 */
export async function POST(req: Request, { params }: Params): Promise<Response> {
  const { id: routeStudyId, subjectId } = await params
  try {
    const access = await validateSubjectAccess(subjectId, routeStudyId, { require: 'clinical.author' })
    const limited = await clinicalRateLimit('study_write', { orgId: access.orgId, userId: access.userId, studyId: access.study.id, req, endpoint: ENDPOINT })
    if (limited) return limited

    const body = await readJsonBody(req)
    const parsed = phoneLinkCreateInput.safeParse(body)
    if (!parsed.success) {
      return Response.json({ error: 'Cuerpo inválido', ...zodIssuesForResponse(parsed.error) }, { status: 400 })
    }
    const { purpose } = parsed.data

    const now = new Date()
    const expiresAt = phoneLinkExpiry(now)
    const consent = purpose === 'consent' ? consentTextForNewLink() : null
    // El token en claro nace acá y se entrega una única vez; acá abajo ya solo viaja su hash.
    const token = generatePhoneLinkToken()
    const tokenHash = hashPhoneLinkToken(token)

    const link = await auditedWrite(
      async (tx) => {
        const created = await insertPhoneLink(
          tx,
          { orgId: access.orgId, studyId: access.study.id, subjectId: access.subject.id },
          {
            purpose,
            tokenHash,
            expiresAt,
            consentTextSha256: consent?.textSha256 ?? null,
            consentVersion: consent?.version ?? null,
            createdBy: access.userId,
          },
        )
        if (purpose === 'consent') {
          // El QR de una constancia se emite a propósito (diseño v2): quién lo generó y cuándo.
          await insertAuditLog(tx, {
            action: 'consent.qr_issued',
            orgId: access.orgId,
            studyId: access.study.id,
            userId: access.userId,
            resourceType: 'phone_link',
            resourceId: created.id,
            // Sin contenido clínico: versión del texto anclado y vencimiento del código.
            metadata: { subjectId: access.subject.id, version: consent?.version ?? null, expiresAt: expiresAt.toISOString() },
          })
        }
        return created
      },
      (created) => ({
        action: 'phone_link.create',
        orgId: access.orgId,
        studyId: access.study.id,
        userId: access.userId,
        resourceType: 'phone_link',
        resourceId: created.id,
        // Sin contenido clínico: propósito, vencimiento y sujeto (identificador, no dato).
        metadata: { purpose, subjectId: access.subject.id, expiresAt: expiresAt.toISOString() },
      }),
    )

    return Response.json(
      { linkId: link.id, url: `/m/${token}`, expiresAt: expiresAt.toISOString() },
      { status: 201, headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    return handleApiError(err)
  }
}
