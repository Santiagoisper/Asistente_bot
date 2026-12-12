import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetPhoneLinksFixture, fx, makePhoneLinksDbMock } from '../../../../../../lib/phone-links/__tests__/phone-links-db-fixture'
import { consentTextSha256, resolveConsentText } from '../../../../../../lib/phone-links/consent-text'
import { generatePhoneLinkToken, hashPhoneLinkToken } from '../../../../../../lib/phone-links/tokens'
import { resetMemoryRateLimitForTests, resetRateLimitWarningsForTests } from '../../../../../../lib/security/rate-limit'

/**
 * El CONTEO del límite de pedidos (brief TELEFONO-QR-CONSENTIMIENTO-20261212,
 * E.1): cada pedido cuenta UNA sola vez por eje. Acá corre el limitador REAL
 * (sin Redis: cuenta en la memoria de este proceso); solo la base es de
 * mentira. El eje por IP se deja holgado para que la única causa posible de
 * un 429 sea el eje por token — así el rechazo tiene una sola explicación.
 */
vi.mock('@ichtys/db', async (importOriginal) => makePhoneLinksDbMock(await importOriginal<typeof import('@ichtys/db')>()))

import { POST } from '../route'

const ORG = '33333333-3333-4333-8333-333333333333'
const STUDY = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '22222222-2222-4222-8222-222222222222'

/** Semilla de un enlace de constancia vivo con el texto real anclado. */
function sembrar() {
  const token = generatePhoneLinkToken()
  const shown = resolveConsentText('v1')!
  fx.phoneLinkRows.push({
    id: 'link-1',
    organizationId: ORG,
    studyId: STUDY,
    subjectId: SUBJECT,
    purpose: 'consent',
    tokenHash: hashPhoneLinkToken(token),
    status: 'pending',
    consentTextSha256: consentTextSha256(shown.text),
    consentVersion: 'v1',
    createdBy: 'user_medica',
    createdAt: new Date('2026-12-12T11:59:00.000Z'),
    expiresAt: new Date('2026-12-12T13:00:00.000Z'),
    usedAt: null,
  })
  return token
}

const CONSENT_BODY = { accepted: true, strokes: [[{ x: 10, y: 20, t: 100 }, { x: 30, y: 25, t: 180 }]], canvas: { w: 390, h: 640 } }
const pedidoValido = (token: string) =>
  POST(
    new Request('http://test/x', { method: 'POST', body: JSON.stringify(CONSENT_BODY), headers: { 'content-type': 'application/json' } }),
    { params: Promise.resolve({ token }) },
  )

beforeEach(() => {
  vi.clearAllMocks()
  // Sin Redis y con el límite prendido: se cuenta en la memoria de este proceso.
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')
  vi.stubEnv('KV_REST_API_URL', '')
  vi.stubEnv('KV_REST_API_TOKEN', '')
  vi.stubEnv('RATE_LIMIT_ENABLED', '')
  // IP holgada (ver el encabezado): el tope real del eje token (3) es el que se prueba.
  vi.stubEnv('RATE_LIMIT_PHONE_UPLOAD_IP_PER_MINUTE', '1000')
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-12T12:00:00.000Z'))
  resetPhoneLinksFixture()
  resetMemoryRateLimitForTests()
  resetRateLimitWarningsForTests()
  process.env.PHI_ENCRYPTION_KEY = 'a'.repeat(64)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
  delete process.env.PHI_ENCRYPTION_KEY
})

describe('cada pedido cuenta UNA sola vez por eje (tope token del upload: 3 por minuto)', () => {
  it('tres pedidos válidos al mismo enlace pasan (202 y dos 409 de already_uploaded); el 4.º es el primero con 429', async () => {
    const token = sembrar()

    const primero = await pedidoValido(token)
    expect(primero.status).toBe(202)

    // El enlace ya recibió su constancia: los reintentos SIGUEN pasando por el
    // contador (las guardas van antes de la base) y el rechazo es 409, no 429.
    for (const n of [2, 3]) {
      const res = await pedidoValido(token)
      expect(res.status, `pedido ${n}`).toBe(409)
      expect(await res.json()).toEqual({ error: 'already_uploaded' })
    }

    const cuarto = await pedidoValido(token)
    expect(cuarto.status).toBe(429)
    const body = (await cuarto.json()) as { error: string; retryAfterSeconds: number }
    expect(body.error).toBe('rate_limited')
    expect(body.retryAfterSeconds).toBeGreaterThanOrEqual(1)
    // El 4.º no tocó la base: las tres transacciones son de los pedidos anteriores.
    expect(fx.transactions).toBe(3)
  })

  it('enlaces falsos: el eje por IP los frena, y cada uno cuenta una vez (el 7.º es el 429, sin transacción)', async () => {
    vi.stubEnv('RATE_LIMIT_PHONE_UPLOAD_IP_PER_MINUTE', '6')
    for (let i = 0; i < 6; i++) {
      // Forma de token válida pero desconocida, distinta entre sí: solo el eje
      // por IP acumula (los falsos no comparten eje de token). Cada uno abre UNA
      // transacción (el 404 de enlace desconocido se confirma contra la base).
      const falso = String.fromCharCode(97 + i).repeat(43)
      const res = await pedidoValido(falso)
      expect(res.status, `falso ${i + 1}`).toBe(404)
      expect(await res.json()).toEqual({ error: 'link_not_found' })
    }
    expect(fx.transactions).toBe(6)

    const septimo = await pedidoValido('z'.repeat(43))
    expect(septimo.status).toBe(429)
    expect(((await septimo.json()) as { error: string }).error).toBe('rate_limited')
    // El 429 sale de la guarda, ANTES de abrir cualquier transacción nueva.
    expect(fx.transactions).toBe(6)
  })
})

/**
 * Mutación L-003: revertí el arreglo — que la llamada con `tokenHash` vuelva a
 * contar TAMBIÉN el eje por IP y que la primera llamada de la ruta vuelva a
 * pasar el hash del token crudo (contando el eje token antes de validar). Con
 * el doble conteo, el primer test debe fallar en el pedido 3 (da 429
 * rate_limited donde se espera 409) y el segundo en el falso 4 (429 donde se
 * espera 404): fallan por el conteo duplicado, no por otra causa.
 */
