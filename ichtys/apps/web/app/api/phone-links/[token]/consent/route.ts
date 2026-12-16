import { db } from '@ichtys/db'
import { createHash } from 'node:crypto'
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
import { insertLocationEvidence } from '../../../../../lib/phone-links/location-evidence'
import { insertPhoneLinkPayload, insertSubjectConsent } from '../../../../../lib/phone-links/store'
import { hashPhoneLinkToken, parsePhoneLinkToken } from '../../../../../lib/phone-links/tokens'
import { encryptClinicalContent } from '../../../../../lib/subjects/phi-fields'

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
        // La copia durable (diseño v2, punto 3): el servidor la guarda AL RECIBIR la
        // constancia, cifrada con la clave global — no espera el retiro de la computadora.
        // El sobre de transporte (arriba) sigue siendo de retiro único (D26); esta copia
        // ya no depende de ese retiro.
        const payloadSha256 = createHash('sha256').update(record.contentEncrypted, 'utf8').digest('hex')
        const durable = await insertSubjectConsent(
          tx,
          { orgId: link.organizationId, studyId: link.studyId, subjectId: link.subjectId },
          {
            phoneLinkId: link.id,
            // purpose === 'consent' garantiza que el enlace trae versión y huella ancladas.
            consentTextVersion: link.consentVersion!,
            consentTextSha256: link.consentTextSha256!,
            consentTextSnapshotEncrypted: encryptClinicalContent(record.text),
            strokesEncrypted: encryptClinicalContent(JSON.stringify({ strokes: parsed.data.strokes, canvas: parsed.data.canvas })),
            payloadSha256,
            recordedAt: now,
            receivedAt: now,
          },
        )
        // Evidencia de presencialidad (D26): llega con la constancia o no llega; si el
        // teléfono no logró posición manda el motivo, y si no manda nada no hay fila —
        // en cualquier caso la constancia YA quedó registrada: la ubicación nunca bloquea.
        const sentLocation = parsed.data.location
        const evidence = sentLocation
          ? await insertLocationEvidence(
              tx,
              { orgId: link.organizationId, studyId: link.studyId, subjectId: link.subjectId },
              {
                moment: 'consent',
                linkId: link.id,
                position: 'latitude' in sentLocation ? sentLocation : undefined,
                missingReason: 'missingReason' in sentLocation ? sentLocation.missingReason : undefined,
                takenAt: now,
              },
            )
          : null
        await insertAuditLog(tx, {
          action: 'consent.recorded',
          orgId: link.organizationId,
          studyId: link.studyId,
          userId: PHONE_ACTOR,
          resourceType: 'subject_consent',
          resourceId: durable.id,
          // Sin contenido clínico, trazos ni coordenadas: ids, versión, las dos huellas,
          // tamaño, hora y —solo como etiqueta cerrada— cómo llegó la ubicación (diseño v2).
          metadata: {
            subjectId: link.subjectId,
            linkId: link.id,
            version: link.consentVersion,
            textSha256: link.consentTextSha256,
            payloadSha256,
            sizeBytes: record.sizeBytes,
            recordedAt: now.toISOString(),
            locationEvidence: evidence ? (evidence.missingReason ?? 'position') : 'not_sent',
          },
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
