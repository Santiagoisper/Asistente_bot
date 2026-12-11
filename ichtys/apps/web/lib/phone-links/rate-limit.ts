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
  context: { req: Request; tokenHash: string; endpoint: string },
): Promise<Response | null> {
  const spec = KINDS[kind]
  const ipKey = `phone-${kind}:ip:${clientIpRateLimitKey(context.req)}`
  const tokenKey = `phone-${kind}:tok:${context.tokenHash}`
  const windowSeconds = 60
  const ejeIp = positiveInt(process.env[`RATE_LIMIT_PHONE_${kind.toUpperCase()}_IP_PER_MINUTE`], spec.ip)
  const ejeToken = positiveInt(process.env[`RATE_LIMIT_PHONE_${kind.toUpperCase()}_TOKEN_PER_MINUTE`], spec.token)

  const results = [
    await enforceSlidingWindowRateLimit({ key: ipKey, limit: ejeIp, windowSeconds, onRedisUnavailable: 'memory' }),
    await enforceSlidingWindowRateLimit({ key: tokenKey, limit: ejeToken, windowSeconds, onRedisUnavailable: 'memory' }),
  ]
  const limited = results.find((result) => result.limited)
  if (!limited) return null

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
