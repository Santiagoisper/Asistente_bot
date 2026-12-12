import { handleApiError, validateSubjectAccess } from '@ichtys/auth'
import { db } from '@ichtys/db'
import { insertAuditLog } from '../../../../../../../../../lib/audit/audited-write'
import { parseRouteUuid } from '../../../../../../../../../lib/api/route-uuid'
import {
  PhoneLinkError,
  expirePayloadWithAudit,
  isPayloadExpired,
  loadPhoneLinkScoped,
} from '../../../../../../../../../lib/phone-links/service'
import { consumePhoneLinkPayload, findPhoneLinkPayload } from '../../../../../../../../../lib/phone-links/store'
import { decryptClinicalContent } from '../../../../../../../../../lib/subjects/phi-fields'
import { clinicalRateLimit } from '../../../../../../../../../lib/security/clinical-rate-limit'

export const runtime = 'nodejs'

type Params = { params: Promise<{ id: string; subjectId: string; linkId: string }> }

const ENDPOINT = '/api/studies/[id]/subjects/[subjectId]/phone-links/[linkId]/payload'

const notFound = () => new Response('Not Found', { status: 404 })

/**
 * GET — retira lo que envió el teléfono, UNA vez (D26). El audio sale como
 * bytes (para el mismo camino del dictado de la computadora: decodificar,
 * transcribir en el navegador, sin cambiar el modelo); la constancia sale
 * como {text, version, textSha256, strokes, recordedAt}. En el mismo momento en
 * que se entrega, el contenido se destruye en la base: 15 minutos o al ser
 * recibido, lo que ocurra primero.
 *
 * La retirada queda registrada dentro de la misma transacción (R3): si el
 * registro no se puede escribir, no se entrega y nada se marca.
 */
export async function GET(_req: Request, { params }: Params): Promise<Response> {
  const { id: routeStudyId, subjectId, linkId: rawLinkId } = await params
  try {
    const access = await validateSubjectAccess(subjectId, routeStudyId)
    const limited = await clinicalRateLimit('record_read', { orgId: access.orgId, userId: access.userId, studyId: access.study.id, endpoint: ENDPOINT })
    if (limited) return limited

    const linkId = parseRouteUuid(rawLinkId)
    if (!linkId) return notFound()

    const now = new Date()
    const delivered = await db.transaction(async (tx) => {
      try {
        const link = await loadPhoneLinkScoped(
          tx,
          { orgId: access.orgId, studyId: access.study.id, subjectId: access.subject.id },
          linkId,
          now,
          { actor: access.userId },
        )
        if (link.status === 'pending') throw new PhoneLinkError('payload_not_found', 404)
        if (link.status === 'consumed') throw new PhoneLinkError('payload_consumed', 409)
        // status === 'received'
        const payload = await findPhoneLinkPayload(tx, link.id)
        if (!payload || isPayloadExpired(payload, now)) {
          // Venció sin que nadie lo retirara: se destruye (si quedaba) y queda registrado.
          await expirePayloadWithAudit(tx, link, access.userId)
          throw new PhoneLinkError('payload_expired', 410)
        }
        if (payload.consumedAt !== null || payload.contentEncrypted === null) {
          // El estado del enlace lo cubre; esto es la red de seguridad del tipo.
          throw new PhoneLinkError('payload_consumed', 409)
        }
        const content = decryptClinicalContent(payload.contentEncrypted)
        await consumePhoneLinkPayload(tx, payload, now)
        await insertAuditLog(tx, {
          action: 'phone_link.consume',
          orgId: access.orgId,
          studyId: access.study.id,
          userId: access.userId,
          resourceType: 'phone_link',
          resourceId: link.id,
          // Sin contenido clínico: qué era, de qué tamaño y qué sujeto (identificador).
          metadata: { subjectId: access.subject.id, purpose: link.purpose, kind: payload.kind, sizeBytes: payload.sizeBytes },
        })
        return { ok: true as const, kind: payload.kind, mime: payload.mime, content }
      } catch (err) {
        // El rechazo viaja como resultado: la destrucción de lo vencido se confirma igual.
        if (err instanceof PhoneLinkError) return { ok: false as const, rejection: err }
        throw err
      }
    })

    if (!delivered.ok) return Response.json({ error: delivered.rejection.code }, { status: delivered.rejection.status })
    if (delivered.kind === 'mic') {
      const bytes = Buffer.from(delivered.content, 'base64')
      return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: {
          'Content-Type': delivered.mime,
          'Content-Length': String(bytes.byteLength),
          'Cache-Control': 'private, no-store',
          'Content-Disposition': 'inline',
          'X-Content-Type-Options': 'nosniff',
        },
      })
    }
    const record = JSON.parse(delivered.content) as {
      text: string
      version: string
      textSha256: string
      strokes: unknown
      recordedAt: string
    }
    return Response.json(
      { text: record.text, version: record.version, textSha256: record.textSha256, strokes: record.strokes, recordedAt: record.recordedAt },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    if (err instanceof Error && err.name === 'PhiConfigError') {
      return Response.json({ error: 'phi_encryption_not_configured' }, { status: 503 })
    }
    return handleApiError(err)
  }
}
