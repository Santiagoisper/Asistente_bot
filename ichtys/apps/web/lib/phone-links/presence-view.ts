import type { PhoneLinkScope } from './store'
import { evaluatePresence, type PresenceEvaluation } from './presence'
import { listLocationEvidence, type DecryptedLocationEvidence } from './location-evidence'

/**
 * Vista de presencialidad para la ficha del sujeto (D26). Toma la evidencia ya
 * guardada y la traduce a lo único que la pantalla necesita: veredicto,
 * distancia aproximada, motivo de ausencia y horas. Las coordenadas se
 * descifran y se descartan ACÁ, en el servidor: nunca cruzan a la respuesta de
 * la API ni a la pantalla.
 *
 * Los tres estados honestos (decisión de Santiago):
 * - «Presencial verificado»: ambas posiciones existen y están cerca.
 * - «A revisar»: ambas existen pero están lejos — una ALERTA para que una
 *   persona mire, jamás la conclusión «no presencial».
 * - «Sin dato»: falta una o las dos, con el motivo legible.
 */

/** Veredicto tal como lo lee la pantalla. `review` ES el «far» de presence.ts, renombrado para que la palabra «no presencial» no exista en la superficie. */
export type PresenceVerdict = 'verified' | 'review' | 'no_data'

/** Cómo quedó la toma más reciente de un momento. */
export type PresenceMomentResult = 'position' | 'denied' | 'no_signal' | 'unsupported' | 'unreadable' | 'not_registered'

export interface PresenceMomentView {
  /** Hubo al menos una toma registrada para este momento. */
  registered: boolean
  /** Hora del SERVIDOR de la toma más reciente, ISO; null si no hubo tomas. */
  takenAt: string | null
  result: PresenceMomentResult
}

export interface PresenceView {
  verdict: PresenceVerdict
  /** Distancia entre las dos tomas, redondeada al metro; null si no hay dos posiciones. */
  distanceM: number | null
  /** Umbral efectivo con el que se comparó (umbral + precisiones), redondeado; null sin dos posiciones. */
  thresholdM: number | null
  /** Qué lado falta cuando el veredicto es «sin dato». */
  missing: 'consent' | 'recording' | 'both' | null
  moments: { consent: PresenceMomentView; recording: PresenceMomentView }
}

function momentView(evidence: DecryptedLocationEvidence | null): PresenceMomentView {
  if (evidence === null) return { registered: false, takenAt: null, result: 'not_registered' }
  const hasPosition = evidence.point.latitude !== null && evidence.point.longitude !== null
  const reason = evidence.point.missingReason
  // Fila inconsistente (posición ilegible y sin motivo): «unreadable», sin
  // inventar ni posición ni motivo — se lee como «sin dato», nunca como «no».
  const result: PresenceMomentResult = hasPosition ? 'position' : (reason ?? 'unreadable')
  return { registered: true, takenAt: evidence.takenAt.toISOString(), result }
}

/**
 * Arma la vista con la evidencia MÁS RECIENTE de cada momento. El cálculo de
 * cercanía es el de presence.ts (función pura, umbral 100 m + precisiones):
 * esta función solo traduce, no vuelve a decidir.
 */
export function buildPresenceView(
  evidence: DecryptedLocationEvidence[],
  options: { thresholdM?: number } = {},
): PresenceView {
  const latest = (moment: DecryptedLocationEvidence['moment']): DecryptedLocationEvidence | null =>
    evidence.find((item) => item.moment === moment) ?? null
  const consent = latest('consent')
  const recording = latest('recording')
  const evaluation: PresenceEvaluation = evaluatePresence(consent?.point ?? null, recording?.point ?? null, options)
  if (evaluation.status === 'no_data') {
    return {
      verdict: 'no_data',
      distanceM: null,
      thresholdM: null,
      missing: evaluation.missing,
      moments: { consent: momentView(consent), recording: momentView(recording) },
    }
  }
  return {
    // «far» se muestra como «a revisar»: alerta para una persona, no conclusión.
    verdict: evaluation.status === 'far' ? 'review' : 'verified',
    distanceM: Math.round(evaluation.distanceM),
    thresholdM: Math.round(evaluation.effectiveThresholdM),
    missing: null,
    moments: { consent: momentView(consent), recording: momentView(recording) },
  }
}

/** Versión con lectura incluida: descifra, evalúa y descarta las coordenadas. */
export async function presenceViewForSubject(scope: PhoneLinkScope, options: { thresholdM?: number } = {}): Promise<PresenceView> {
  return buildPresenceView(await listLocationEvidence(scope), options)
}
