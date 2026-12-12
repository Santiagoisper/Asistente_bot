import { db } from '@ichtys/db'
import { insertAuditLog } from '../../../../lib/audit/audited-write'
import { PhoneLinkError, PHONE_ACTOR, loadPhoneLinkByToken } from '../../../../lib/phone-links/service'
import { resolveConsentText, consentTextSha256 } from '../../../../lib/phone-links/consent-text'
import { phoneLinkRateLimit } from '../../../../lib/phone-links/rate-limit'
import { hashPhoneLinkToken, parsePhoneLinkToken } from '../../../../lib/phone-links/tokens'

export const runtime = 'nodejs'

type Params = { params: Promise<{ token: string }> }

const ENDPOINT = '/api/phone-links/[token]'

/** Igual que uno que no existe: no se confirma nada sobre un token que no tiene la forma de uno. */
const notFound = () => Response.json({ error: 'link_not_found' }, { status: 404 })

/**
 * GET — lo que el teléfono necesita para abrir el enlace: el propósito, hasta
 * cuándo vale y, en una constancia, el texto tal como se ancló al crearlo. Y
 * NADA MÁS: ni nombre ni código del sujeto, ni estudio, ni organización. El
 * teléfono consulta con su única llave (D26).
 *
 * El registro del canje va antes de entregar: si no se puede registrar, no se
 * entrega nada (R3). Y los vencimientos se marcan acá: el primer toque
 * después de la fecha destruye el sobre si quedaba y deja el enlace vencido
 * con su registro, en la misma transacción.
 */
export async function GET(req: Request, { params }: Params): Promise<Response> {
  const { token: rawToken } = await params
  try {
    // El eje por IP viene primero: también frena el bombardeo de tokens inventados.
    const ipLimited = await phoneLinkRateLimit('redeem', { req, tokenHash: null, endpoint: ENDPOINT })
    if (ipLimited) return ipLimited

    const token = parsePhoneLinkToken(rawToken)
    if (!token) return notFound()

    // El eje por token, ya con el hash del token que vale: cada pedido cuenta UNA vez por eje.
    const tokenHash = hashPhoneLinkToken(token)
    const limited = await phoneLinkRateLimit('redeem', { req, tokenHash, endpoint: ENDPOINT })
    if (limited) return limited

    const now = new Date()
    const outcome = await db.transaction(async (tx) => {
      try {
        const link = await loadPhoneLinkByToken(tx, tokenHash, now, { actor: PHONE_ACTOR })
        // Primero qué se muestra; después el registro: un canje que no entrega nada
        // (texto cambiado) tampoco se audita como si hubiera entregado.
        let consent: { text: string; version: string } | undefined
        if (link.purpose === 'consent') {
          const shown = resolveConsentText(link.consentVersion)
          if (!shown || consentTextSha256(shown.text) !== link.consentTextSha256) {
            // El texto del servidor cambió debajo de un enlace vivo: no se muestra otro.
            return { ok: false as const, rejection: new PhoneLinkError('consent_text_changed', 409) }
          }
          consent = { text: shown.text, version: shown.version }
        }
        // Antes de entregar: el canje queda registrado aunque el teléfono se quede sin señal.
        await insertAuditLog(tx, {
          action: 'phone_link.redeem',
          orgId: link.organizationId,
          studyId: link.studyId,
          userId: PHONE_ACTOR,
          resourceType: 'phone_link',
          resourceId: link.id,
          // Sin contenido clínico: el propósito, nada más.
          metadata: { purpose: link.purpose },
        })
        return { ok: true as const, purpose: link.purpose, expiresAt: link.expiresAt, consent }
      } catch (err) {
        // El rechazo viaja como resultado: un vencimiento marcado adentro se confirma igual.
        if (err instanceof PhoneLinkError) return { ok: false as const, rejection: err }
        throw err
      }
    })

    if (!outcome.ok) return Response.json({ error: outcome.rejection.code }, { status: outcome.rejection.status })
    const answer: Record<string, unknown> = { purpose: outcome.purpose, expiresAt: outcome.expiresAt.toISOString() }
    if ('consent' in outcome && outcome.consent) answer['consent'] = outcome.consent
    return Response.json(answer, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    console.error('[api] phone-link redeem error', err)
    return new Response('Internal Server Error', { status: 500 })
  }
}
