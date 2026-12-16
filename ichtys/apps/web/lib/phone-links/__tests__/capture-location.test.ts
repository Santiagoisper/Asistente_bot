// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { captureLocation, LOCATION_TIMEOUT_MS } from '../capture-location'

/**
 * Captura de ubicación como evidencia (D26): resuelve SIEMPRE (posición o
 * motivo), nunca lanza, timeout propio, y PERMISSION_DENIED se distingue de
 * «sin señal». Con happy-dom porque toca navigator.
 */

type Success = (position: { coords: { latitude: number; longitude: number; accuracy: number } }) => void
type Failure = (error: { code: number }) => void

/** Geolocalización de mentira: captura los callbacks para dispararlos a mano. */
function stubGeolocation(getCurrentPosition: (ok: Success, fail: Failure) => void) {
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition } })
}
const position = (latitude: number, longitude: number, accuracy: number) => ({ coords: { latitude, longitude, accuracy } })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('captureLocation (D26)', () => {
  it('sin navigator.geolocation → unsupported, sin esperar', async () => {
    vi.stubGlobal('navigator', {})
    await expect(captureLocation()).resolves.toEqual({ missingReason: 'unsupported' })
  })

  it('posición válida → latitude/longitude redondeadas a 6 decimales y precisión entera', async () => {
    stubGeolocation((ok) => ok(position(-34.60112233445566, -58.3820011, 18.6)))
    await expect(captureLocation()).resolves.toEqual({ latitude: -34.601122, longitude: -58.382001, accuracyM: 19 })
  })

  it('coordenadas fuera del planeta se recortan al rango válido', async () => {
    stubGeolocation((ok) => ok(position(120, -250, 5)))
    const result = await captureLocation()
    expect(result).toEqual({ latitude: 90, longitude: -180, accuracyM: 5 })
  })

  it('PERMISSION_DENIED (código 1) → denied: la persona dijo que no', async () => {
    stubGeolocation((_ok, fail) => fail({ code: 1 }))
    await expect(captureLocation()).resolves.toEqual({ missingReason: 'denied' })
  })

  it('POSITION_UNAVAILABLE (2) y TIMEOUT (3) del navegador → no_signal', async () => {
    stubGeolocation((_ok, fail) => fail({ code: 2 }))
    await expect(captureLocation()).resolves.toEqual({ missingReason: 'no_signal' })
    stubGeolocation((_ok, fail) => fail({ code: 3 }))
    await expect(captureLocation()).resolves.toEqual({ missingReason: 'no_signal' })
  })

  it('coordenadas no finitas → no_signal, no una posición basura', async () => {
    stubGeolocation((ok) => ok(position(Number.NaN, -58.38, 10)))
    await expect(captureLocation()).resolves.toEqual({ missingReason: 'no_signal' })
  })

  it('el reloj propio corta: sin callbacks del navegador → no_signal al vencer el timeout', async () => {
    stubGeolocation(() => {})
    vi.useFakeTimers()
    const promise = captureLocation()
    const verdict = promise.then((value) => value)
    await vi.advanceTimersByTimeAsync(LOCATION_TIMEOUT_MS)
    await expect(verdict).resolves.toEqual({ missingReason: 'no_signal' })
  })

  it('resuelve UNA sola vez: el callback tardío tras el timeout no cambia el veredicto', async () => {
    let ok: Success | undefined
    stubGeolocation((captured) => {
      ok = captured
    })
    vi.useFakeTimers()
    const verdict = captureLocation().then((value) => value)
    await vi.advanceTimersByTimeAsync(LOCATION_TIMEOUT_MS)
    ok?.(position(1, 2, 3))
    await expect(verdict).resolves.toEqual({ missingReason: 'no_signal' })
  })
})

/**
 * Mutaciones L-003 (sed inverso, NUNCA git checkout --):
 * 1. `error?.code === GEO_PERMISSION_DENIED ? 'denied' : 'no_signal'` → siempre 'no_signal':
 *    el test de denied debe fallar.
 *
 * Nota: no hay mutación del settle porque NO existe guardia propia — la
 * inmutabilidad del veredicto la da la semántica de Promise (un resolve
 * posterior es no-op), y el test de «resuelve UNA sola vez» verifica ese
 * comportamiento observable del módulo, no una guardia interna.
 */
