/**
 * Captura de ubicación como evidencia de presencialidad (D26).
 *
 * Reglas de la casa:
 * - SOLO se llama tras un gesto del usuario (tocar «Enviar constancia» o
 *   «Grabar»), con el propósito visible en pantalla antes de pedir el permiso.
 * - Timeout corto: la visita no espera al GPS.
 * - Resuelve SIEMPRE con posición o motivo de ausencia; NUNCA lanza ni
 *   bloquea el flujo que la acompaña. La ausencia es un dato legítimo.
 * - Se redondea a 6 decimales (~0.11 m): alcanza de sobra para un umbral de
 *   100 m y no guarda dígitos de precisión falsa del sensor.
 */

/** Lo que el teléfono logró (o no) capturar; la forma que viaja al servidor. */
export type CapturedLocation =
  | { latitude: number; longitude: number; accuracyM?: number }
  | { missingReason: 'denied' | 'no_signal' | 'unsupported' }

/** Tope de espera: pasado este tiempo, «sin señal». */
export const LOCATION_TIMEOUT_MS = 8_000

/** Código de error del navegador para «el usuario dijo que no». */
const GEO_PERMISSION_DENIED = 1

export function captureLocation(timeoutMs: number = LOCATION_TIMEOUT_MS): Promise<CapturedLocation> {
  return new Promise((resolve) => {
    const geolocation = typeof navigator === 'undefined' ? undefined : navigator.geolocation
    if (!geolocation || typeof geolocation.getCurrentPosition !== 'function') {
      resolve({ missingReason: 'unsupported' })
      return
    }
    // La propia Promise ignora resolves posteriores: un callback tardío que
    // llegue después del timeout no puede cambiar el veredicto ya entregado
    // (verificado en las pruebas; una guardia extra sería código muerto).
    const finish = (value: CapturedLocation) => resolve(value)
    // Reloj propio además del del navegador: en teléfonos viejos el callback
    // puede no volver nunca, y la visita no puede quedarse esperando.
    const timer = setTimeout(() => finish({ missingReason: 'no_signal' }), timeoutMs)
    geolocation.getCurrentPosition(
      (position) => {
        clearTimeout(timer)
        const { latitude, longitude, accuracy } = position.coords
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
          finish({ missingReason: 'no_signal' })
          return
        }
        const round = (value: number, limit: number) => Math.min(limit, Math.max(-limit, Math.round(value * 1e6) / 1e6))
        finish({
          latitude: round(latitude, 90),
          longitude: round(longitude, 180),
          ...(Number.isFinite(accuracy) ? { accuracyM: Math.round(accuracy) } : {}),
        })
      },
      (error) => {
        clearTimeout(timer)
        // PERMISSION_DENIED es una decisión de la persona; todo lo demás
        // (POSITION_UNAVAILABLE, TIMEOUT, desconocido) es «sin señal».
        finish({ missingReason: error?.code === GEO_PERMISSION_DENIED ? 'denied' : 'no_signal' })
      },
      {
        timeout: timeoutMs,
        // Una lectura de hasta 30 s de antigüedad sirve: la presencialidad se
        // mide entre dos tomas de la misma visita, no contra un reloj exacto.
        maximumAge: 30_000,
        // Sin alta precisión: el umbral es de 100 m y la batería del paciente no
        // se gasta en lo que no aporta a la evidencia.
        enableHighAccuracy: false,
      },
    )
  })
}
