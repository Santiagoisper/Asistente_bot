import { db } from '@ichtys/db'
import { insertAuditLog } from '../../../../../lib/audit/audited-write'
import { MAX_PHONE_CONSENT_BODY_BYTES } from '../../../../../lib/api/limits'
import { locationEvidenceInput } from '../../../../../lib/api/input-schemas'
import { readJsonBody } from '../../../../../lib/api/body-limit'
import { zodIssuesForResponse } from '../../../../../lib/api/zod-issues'
import { insertLocationEvidence } from '../../../../../lib/phone-links/location-evidence'
import { PHONE_ACTOR } from '../../../../../lib/phone-links/service'
import { phoneLinkRateLimit } from '../../../../../lib/phone-links/rate-limit'
import { peekPhoneLinkByTokenHash } from '../../../../../lib/phone-links/store'
import { hashPhoneLinkToken, parsePhoneLinkToken } from '../../../../../lib/phone-links/tokens'

export const runtime = 'nodejs'

type Params = { params: Promise<{ token: string }> }

const ENDPOINT = '/api/phone-links/[token]/location'

/** Igual que uno que no existe: no se confirma nada sobre un token que no tiene la forma de uno. */
const notFound = () => Response.json({ error: 'link_not_found' }, { status: 404 })

/**
 * POST — evidencia de ubicación al INICIAR la grabación del médico (D26).
 * Público: el token es la única llave. El cuerpo es JSON: una posición
 * (lat/lng/precisión) o un motivo de ausencia — la ubicación nunca bloquea la
 * grabación, así que este envío es «best effort»: si no llega, la visita
 * simplemente queda «sin dato» de este lado.
 *
 * NO consume el enlace: se mira sin bloqueo (peek). Un enlace ya `received`
 * (audio ya subido) sigue aceptando la evidencia, porque la captura ocurre al
 * empezar a grabar y una retransmisión por red puede llegar después del audio.
 * Cada envío es un hecho que se registra; la lectura toma el más reciente.
 */
export async function POST(req: Request, { params }: Params): Promise<Response> {
  const { token: rawToken } = await params
  try {
    // Solo el eje por IP: frena el bombardeo de enlaces falsos antes de tocar la base.
    const ipLimited = await phoneLinkRateLimit('upload', { req, tokenHash: null, endpoint: ENDPOINT })
    if (ipLimited) return ipLimited

    const token = parsePhoneLinkToken(rawToken)
    if (!token) return notFound()

    // Solo el eje por token: la IP ya contó arriba; cada pedido cuenta UNA vez por eje.
    const tokenHash = hashPhoneLinkToken(token)
    const limited = await phoneLinkRateLimit('upload', { req, tokenHash, endpoint: ENDPOINT })
    if (limited) return limited

    // Mirada sin bloqueo NI consumo: solo decide si el enlace está vivo y es de micrófono.
    const link = await peekPhoneLinkByTokenHash(tokenHash)
    if (!link) return notFound()
    if (link.purpose !== 'mic') return Response.json({ error: 'purpose_mismatch' }, { status: 409 })
    if (link.status === 'revoked') return Response.json({ error: 'link_revoked' }, { status: 410 })
    const now = new Date()
    if (link.status === 'expired' || link.expiresAt.getTime() <= now.getTime()) {
      return Response.json({ error: 'link_expired' }, { status: 410 })
    }

    const body = await readJsonBody(req, { limitBytes: MAX_PHONE_CONSENT_BODY_BYTES })
    const parsed = locationEvidenceInput.safeParse(body)
    if (!parsed.success) {
      return Response.json({ error: 'Cuerpo inválido', ...zodIssuesForResponse(parsed.error) }, { status: 400 })
    }

    const sent = parsed.data
    await db.transaction(async (tx) => {
      const evidence = await insertLocationEvidence(
        tx,
        { orgId: link.organizationId, studyId: link.studyId, subjectId: link.subjectId },
        {
          moment: 'recording',
          linkId: link.id,
          position: 'latitude' in sent ? sent : undefined,
          missingReason: 'missingReason' in sent ? sent.missingReason : undefined,
          takenAt: now,
        },
      )
      await insertAuditLog(tx, {
        action: 'location_evidence.recorded',
        orgId: link.organizationId,
        studyId: link.studyId,
        userId: PHONE_ACTOR,
        resourceType: 'location_evidence',
        resourceId: evidence.id,
        // Sin coordenadas ni PII: ids, momento y —como etiqueta cerrada— si hubo
        // posición o qué motivo de ausencia llegó. La hora es la del servidor.
        metadata: {
          linkId: link.id,
          moment: 'recording',
          result: evidence.missingReason ?? 'position',
          takenAt: now.toISOString(),
        },
      })
    })
    return new Response(null, { status: 202 })
  } catch (err) {
    if (err instanceof Error && err.name === 'PhiConfigError') {
      return Response.json({ error: 'phi_encryption_not_configured' }, { status: 503 })
    }
    if (err instanceof Error && err.name === 'JsonBodyTooLargeError') {
      return Response.json({ error: 'location_too_large' }, { status: 413 })
    }
    if (err instanceof SyntaxError) {
      return Response.json({ error: 'Cuerpo inválido' }, { status: 400 })
    }
    console.error('[api] phone-link location error', err)
    return new Response('Internal Server Error', { status: 500 })
  }
}
