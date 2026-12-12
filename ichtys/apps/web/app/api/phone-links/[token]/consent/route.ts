import { db } from '@ichtys/db'
import { insertAuditLog } from '../../../../../lib/audit/audited-write'
import { MAX_PHONE_CONSENT_BODY_BYTES } from '../../../../../lib/api/limits'
import { phoneConsentInput } from '../../../../../lib/api/input-schemas'
import { readJsonBody } from '../../../../../lib/api/body-limit'
import { zodIssuesForResponse } from '../../../../../lib/api/zod-issues'
import {
  PhoneLinkError,
  PHONE_ACTOR,
  buildConsentRecord,
  loadPhoneLinkByToken,
  phonePayloadExpiry,
} from '../../../../../lib/phone-links/service'
import { phoneLinkRateLimit } from '../../../../../lib/phone-links/rate-limit'
import { insertPhoneLinkPayload } from '../../../../../lib/phone-links/store'
import { hashPhoneLinkToken, parsePhoneLinkToken } from '../../../../../lib/phone-links/tokens'

export const runtime = 'nodejs'

type Params = { params: Promise<{ token: string }> }

const ENDPOINT = '/api/phone-links/[token]/consent'

/** Igual que uno que no existe: no se confirma nada sobre un token que no tiene la forma de uno. */
const notFound = () => Response.json({ error: 'link_not_found' }, { status: 404 })

/**
 * POST — la constancia de lectura y conformidad (D26). Público: el token es
 * la única llave. El cuerpo trae el «Estoy de acuerdo» y el trazo del dedo; el
 * TEXTO no lo manda el teléfono: el servidor guarda el texto que él mismo
 * mostró (el anclado al crear el enlace), con su huella y su versión. Si el
 * texto del servidor cambió, el envío se rechaza: la conformidad vale sobre el
 * texto que se mostró, no sobre otro.
 *
 * En pantalla esto se llama «constancia de lectura y conformidad», nunca
 * «firma» (regla R7 del marco normativo).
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

    const body = await readJsonBody(req, { limitBytes: MAX_PHONE_CONSENT_BODY_BYTES })
    const parsed = phoneConsentInput.safeParse(body)
    if (!parsed.success) {
      return Response.json({ error: 'Cuerpo inválido', ...zodIssuesForResponse(parsed.error) }, { status: 400 })
    }

    const now = new Date()
    const outcome = await db.transaction(async (tx) => {
      try {
        const link = await loadPhoneLinkByToken(tx, tokenHash, now, {
          actor: PHONE_ACTOR,
          usedRejection: { code: 'already_uploaded', status: 409 },
        })
        if (link.purpose !== 'consent') throw new PhoneLinkError('purpose_mismatch', 409)
        const record = buildConsentRecord(link, parsed.data.accepted, parsed.data.strokes, parsed.data.canvas, now)
        await insertPhoneLinkPayload(tx, {
          linkId: link.id,
          kind: 'consent',
          mime: 'application/json',
          sizeBytes: record.sizeBytes,
          contentEncrypted: record.contentEncrypted,
          expiresAt: phonePayloadExpiry(now, link.expiresAt),
          now,
        })
        await insertAuditLog(tx, {
          action: 'phone_link.upload',
          orgId: link.organizationId,
          studyId: link.studyId,
          userId: PHONE_ACTOR,
          resourceType: 'phone_link',
          resourceId: link.id,
          // Sin contenido clínico: sujeto (identificador) y versión del texto mostrado.
          metadata: { subjectId: link.subjectId, purpose: 'consent', version: link.consentVersion, sizeBytes: record.sizeBytes },
        })
        return { ok: true as const }
      } catch (err) {
        // El rechazo viaja como resultado: un vencimiento marcado adentro se confirma igual.
        if (err instanceof PhoneLinkError) return { ok: false as const, rejection: err }
        throw err
      }
    })
    if (!outcome.ok) return Response.json({ error: outcome.rejection.code }, { status: outcome.rejection.status })
    return new Response(null, { status: 202 })
  } catch (err) {
    if (err instanceof Error && err.name === 'PhiConfigError') {
      return Response.json({ error: 'phi_encryption_not_configured' }, { status: 503 })
    }
    if (err instanceof Error && err.name === 'JsonBodyTooLargeError') {
      return Response.json({ error: 'consent_too_large' }, { status: 413 })
    }
    if (err instanceof SyntaxError) {
      return Response.json({ error: 'Cuerpo inválido' }, { status: 400 })
    }
    console.error('[api] phone-link consent error', err)
    return new Response('Internal Server Error', { status: 500 })
  }
}
