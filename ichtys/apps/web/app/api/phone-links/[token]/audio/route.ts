import { db } from '@ichtys/db'
import { insertAuditLog } from '../../../../../lib/audit/audited-write'
import { baseMime, DICTATION_AUDIO_MAX_BYTES } from '../../../../../lib/dictation/audio-store'
import {
  PhoneLinkError,
  PHONE_ACTOR,
  buildAudioEnvelope,
  loadPhoneLinkByToken,
  phonePayloadExpiry,
} from '../../../../../lib/phone-links/service'
import { phoneLinkRateLimit } from '../../../../../lib/phone-links/rate-limit'
import { insertPhoneLinkPayload, peekPhoneLinkByTokenHash } from '../../../../../lib/phone-links/store'
import { hashPhoneLinkToken, parsePhoneLinkToken } from '../../../../../lib/phone-links/tokens'

export const runtime = 'nodejs'

type Params = { params: Promise<{ token: string }> }

const ENDPOINT = '/api/phone-links/[token]/audio'

/** Igual que uno que no existe: no se confirma nada sobre un token que no tiene la forma de uno. */
const notFound = () => Response.json({ error: 'link_not_found' }, { status: 404 })

/**
 * POST — el audio del micrófono del teléfono (D26). Público: el token es la
 * única llave. El cuerpo son los bytes; el tipo va en Content-Type (los mismos
 * que acepta el dictado en la computadora: el audio sigue el mismo camino).
 *
 * El envío es UNO por enlace, y el contenido vence en minutos. Llega cifrado
 * con la clave de los datos clínicos (R5) y el servidor no lo toca: no se
 * transcribe acá, no sale a ningún proveedor, no se escucha. Se destruye al
 * ser retirado por la computadora o al vencer, lo que ocurra primero.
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

    const mime = baseMime(req.headers.get('content-type'))
    if (!mime) return Response.json({ error: 'unsupported_audio_type' }, { status: 415 })

    // Tope en dos capas: el anunciado se rechaza sin leer un byte; el real, a mitad de camino.
    const declared = Number(req.headers.get('content-length') ?? '')
    if (Number.isFinite(declared) && declared > DICTATION_AUDIO_MAX_BYTES) {
      return Response.json({ error: 'audio_too_large', maxBytes: DICTATION_AUDIO_MAX_BYTES }, { status: 413 })
    }

    // Mirada rápida sin bloqueo: un token muerto no hace leer megabytes. Solo
    // decide si se lee el cuerpo; la causa exacta la da la lectura con bloqueo.
    const peek = await peekPhoneLinkByTokenHash(tokenHash)
    if (!peek || peek.purpose !== 'mic' || peek.status !== 'pending') {
      const now = new Date()
      const outcome = await db.transaction(async (tx) => {
        try {
          const link = await loadPhoneLinkByToken(tx, tokenHash, now, {
            actor: PHONE_ACTOR,
            usedRejection: { code: 'already_uploaded', status: 409 },
          })
          if (link.purpose !== 'mic') throw new PhoneLinkError('purpose_mismatch', 409)
          // Entre la mirada y el bloqueo cambió: volvió a estar vivo. Se lee el cuerpo.
          return null
        } catch (err) {
          // El rechazo viaja como resultado: un vencimiento marcado adentro se confirma igual.
          if (err instanceof PhoneLinkError) return err
          throw err
        }
      })
      if (outcome) return Response.json({ error: outcome.code }, { status: outcome.status })
    }

    const bytes = new Uint8Array(await req.arrayBuffer())
    if (bytes.byteLength === 0) return Response.json({ error: 'empty_audio' }, { status: 400 })
    if (bytes.byteLength > DICTATION_AUDIO_MAX_BYTES) {
      return Response.json({ error: 'audio_too_large', maxBytes: DICTATION_AUDIO_MAX_BYTES }, { status: 413 })
    }

    const now = new Date()
    const envelope = buildAudioEnvelope(bytes)
    const outcome = await db.transaction(async (tx) => {
      try {
        const link = await loadPhoneLinkByToken(tx, tokenHash, now, {
          actor: PHONE_ACTOR,
          usedRejection: { code: 'already_uploaded', status: 409 },
        })
        if (link.purpose !== 'mic') throw new PhoneLinkError('purpose_mismatch', 409)
        await insertPhoneLinkPayload(tx, {
          linkId: link.id,
          kind: 'mic',
          mime,
          sizeBytes: envelope.sizeBytes,
          contentEncrypted: envelope.contentEncrypted,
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
          // Sin contenido clínico: sujeto (identificador), tipo y tamaño.
          metadata: { subjectId: link.subjectId, purpose: 'mic', mime, sizeBytes: envelope.sizeBytes },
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
    console.error('[api] phone-link audio error', err)
    return new Response('Internal Server Error', { status: 500 })
  }
}
