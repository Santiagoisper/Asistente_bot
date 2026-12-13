import { getOrCreateRequestId, log, makeRecord } from '../observability/logger'
import { clientIpRateLimitKey, enforceSlidingWindowRateLimit } from '../security/rate-limit'

/**
 * El límite de las rutas PÚBLICAS del enlace por QR: el teléfono no tiene
 * sesión, así que se cuenta por dos ejes a la vez:
 *
 * - Por IP: frena el barrido de tokens inventados desde una conexión.
 * - Por token: frena los reintentos sobre un enlace puntual, viva o no el
 *   token (el eje cuenta el hash, así el contador no deja el token en claro
 *   en ningún registro).
 *
 * Cada pedido pasa por DOS llamadas, y cada llamada cuenta UN solo eje: si
 * una misma llamada contara ambos, el pedido quedaría contado dos veces y el
 * tope rendiría la mitad (brief TELEFONO-QR-CONSENTIMIENTO-20261212, E.1):
 *
 * - Antes de validar el token: `tokenHash: null` → solo el eje por IP. Ese
 *   chequeo sigue primero: frena el bombardeo de enlaces falsos antes de
 *   tocar la base.
 * - Después de validar el token: `tokenHash` con su hash → solo el eje por
 *   token, que frena los reintentos sobre un enlace puntual.
 *
 * Si el servicio de conteo no está, se cuenta en este proceso y el pedido
 * sigue (igual que las rutas clínicas): un límite no puede dejar a un
 * paciente sin poder terminar su lectura. Contado por proceso, el tope es
 * más flojo que el real, nunca más estricto.
 */

export type PhoneLinkLimitKind = 'redeem' | 'upload'

interface KindSpec {
  ip: number
  token: number
}

/** Topes por minuto. Cada eje se cambia con RATE_LIMIT_PHONE_<TIPO>_<EJE>_PER_MINUTE. */
const KINDS: Record<PhoneLinkLimitKind, KindSpec> = {
  // El teléfono abre la pantalla una vez y reintenta poco.
  redeem: { ip: 30, token: 12 },
  // Un solo envío por enlace; un par de reintentos de red.
  upload: { ip: 6, token: 3 },
}

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? '', 10)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

export async function phoneLinkRateLimit(
  kind: PhoneLinkLimitKind,
  context: { req: Request; tokenHash: string | null; endpoint: string },
): Promise<Response | null> {
  const spec = KINDS[kind]
  const windowSeconds = 60
  const ejeIp = positiveInt(process.env[`RATE_LIMIT_PHONE_${kind.toUpperCase()}_IP_PER_MINUTE`], spec.ip)
  const ejeToken = positiveInt(process.env[`RATE_LIMIT_PHONE_${kind.toUpperCase()}_TOKEN_PER_MINUTE`], spec.token)

  // Un eje por llamada (ver el encabezado): `null` = todavía no se sabe si el token vale.
  const axis =
    context.tokenHash === null
      ? { key: `phone-${kind}:ip:${clientIpRateLimitKey(context.req)}`, limit: ejeIp }
      : { key: `phone-${kind}:tok:${context.tokenHash}`, limit: ejeToken }
  const limited = await enforceSlidingWindowRateLimit({ ...axis, windowSeconds, onRedisUnavailable: 'memory' })
  if (!limited.limited) return null

  const retryAfterSeconds = Math.max(1, limited.retryAfterSeconds)
  log(
    makeRecord({
      requestId: getOrCreateRequestId(context.req),
      level: 'warn',
      event: 'api.rate_limit.blocked',
      endpoint: context.endpoint,
      method: context.req.method,
      statusCode: 429,
    }),
  )
  return Response.json(
    {
      error: 'rate_limited',
      retryAfterSeconds,
      message: 'Demasiados pedidos seguidos. No se guardó nada. Esperá un momento y volvé a intentar.',
    },
    { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } },
  )
}
