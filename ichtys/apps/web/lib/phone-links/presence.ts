/**
 * Cercanía entre las dos evidencias de ubicación de una misma visita (D26).
 *
 * Decisiones de Santiago:
 * - La ubicación es SOLO evidencia: jamás bloquea el consentimiento ni la grabación.
 * - Se toma en exactamente dos momentos: al aceptar el consentimiento (paciente) y
 *   al iniciar la grabación (médico). Nunca en cada «Seguir».
 * - El dato faltante no es un «no»: si falta alguna de las dos posiciones el
 *   resultado es «sin dato» (status 'no_data'), nunca «no presencial».
 * - «Presencial verificado» exige AMBAS posiciones y que estén cerca.
 *
 * El umbral efectivo suma la precisión reportada por cada dispositivo: dos lecturas
 * con ±30 m de incertidumbre a 140 m de distancia siguen «cerca» con el umbral por
 * defecto de 100 m. Sin precisión reportada se aporta 0 (nunca se asume).
 */

/** Umbral base por defecto, en metros. */
export const DEFAULT_PRESENCE_THRESHOLD_M = 100

/** Radio medio de la Tierra en metros (IUGG). */
const EARTH_RADIUS_M = 6371008.8

/**
 * Una evidencia de ubicación tal como queda en la base: o hay posición
 * (lat/lng y precisión opcional), o hay motivo de ausencia. Nunca ambas.
 */
export type LocationEvidencePoint = {
  latitude: number | null
  longitude: number | null
  /** Precisión reportada por el dispositivo en metros; null = no reportada. */
  accuracyM: number | null
  /** Por qué no hay posición; null si la hay. */
  missingReason: 'denied' | 'no_signal' | 'unsupported' | null
}

/** Punto con coordenadas listas para haversine. */
export interface LatLng {
  latitude: number
  longitude: number
}

/**
 * Distancia gran-círculo entre dos puntos, en metros. Función pura: no valida
 * rangos (eso queda en el borde de la API con zod) ni redondea.
 */
export function haversineDistanceM(a: LatLng, b: LatLng): number {
  const toRad = Math.PI / 180
  const phiA = a.latitude * toRad
  const phiB = b.latitude * toRad
  const dPhi = (b.latitude - a.latitude) * toRad
  const dLambda = (b.longitude - a.longitude) * toRad
  const sinPhi = Math.sin(dPhi / 2)
  const sinLambda = Math.sin(dLambda / 2)
  const h = sinPhi * sinPhi + Math.cos(phiA) * Math.cos(phiB) * sinLambda * sinLambda
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/**
 * Qué lado(s) de la pareja falta(n). «both» también cubre el caso de que la
 * evidencia ni siquiera exista (p. ej. visita anterior a esta funcionalidad).
 */
export type PresenceMissing = 'consent' | 'recording' | 'both'

export type PresenceEvaluation =
  | { status: 'verified'; distanceM: number; effectiveThresholdM: number }
  | { status: 'far'; distanceM: number; effectiveThresholdM: number }
  | { status: 'no_data'; missing: PresenceMissing }

function hasPosition(point: LocationEvidencePoint | null | undefined): point is LocationEvidencePoint & LatLng {
  return point !== null && point !== undefined && point.latitude !== null && point.longitude !== null
}

/**
 * Evalúa presencialidad con las dos evidencias. «verified» solo si ambas
 * posiciones existen y la distancia no supera el umbral efectivo
 * (umbral + precisión de ambas lecturas; el «<=» incluye el borde exacto).
 * Si falta una o las dos → 'no_data' con qué falta. Jamás «no presencial».
 */
export function evaluatePresence(
  consent: LocationEvidencePoint | null | undefined,
  recording: LocationEvidencePoint | null | undefined,
  options: { thresholdM?: number } = {},
): PresenceEvaluation {
  const consentHas = hasPosition(consent)
  const recordingHas = hasPosition(recording)
  if (!consentHas && !recordingHas) return { status: 'no_data', missing: 'both' }
  if (!consentHas) return { status: 'no_data', missing: 'consent' }
  if (!recordingHas) return { status: 'no_data', missing: 'recording' }

  const thresholdM = options.thresholdM ?? DEFAULT_PRESENCE_THRESHOLD_M
  const effectiveThresholdM = thresholdM + (consent.accuracyM ?? 0) + (recording.accuracyM ?? 0)
  const distanceM = haversineDistanceM(consent, recording)
  return distanceM <= effectiveThresholdM
    ? { status: 'verified', distanceM, effectiveThresholdM }
    : { status: 'far', distanceM, effectiveThresholdM }
}
