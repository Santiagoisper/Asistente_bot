import type { RetrievedChunk } from './retriever'
import type { AnswerConfidence } from '@ichtys/db'

/**
 * guardrails.ts — lógica de confianza, umbral, fallback e i18n.
 *
 * Principio (PRD §5, CLAUDE.md 6): una respuesta incorrecta con apariencia de
 * certeza es peor que ninguna respuesta. El fallback es una feature.
 */

/** Mínimo de chunks por encima del umbral para intentar responder. */
export const MIN_CHUNKS_FOR_ANSWER = 1

/**
 * Umbral mínimo de similitud coseno para considerar un chunk como evidencia.
 *
 * Calibrado empíricamente para text-embedding-3-small (EMBEDDING_MODEL), cuya
 * escala de similitud es más baja que la de modelos anteriores: en el estudio
 * mock metabólico (phase 10B) los pares relevantes puntúan ~0.40-0.55 y el
 * ruido queda <0.30. El valor histórico 0.75 filtraba el 100% de la evidencia
 * real y producía insufficient_evidence sistemático.
 *
 * Rebajado a 0.15 tras smoke-test con protocolos reales en español (GZBO):
 * el texto clínico en castellano produce scores más bajos con este modelo —
 * los pares relevantes caen en ~0.15-0.30. El ruido real (<0.10) sigue
 * filtrado. Recalibrar si aparecen falsos positivos sistemáticos.
 */
export const MIN_SIMILARITY_THRESHOLD = 0.15

/**
 * Piso de similitud del espacio de vectores en uso, leído de
 * EMBEDDING_MIN_SIMILARITY (número entre 0 y 1). Sin la variable, 0: no cambia
 * nada.
 *
 * Por qué existe: el 0,15 de arriba se calibró para text-embedding-3-small. Con
 * intfloat/multilingual-e5-large (servidor propio, desde el 21/12/2026) todas
 * las similitudes caen altas: en una prueba del 26/12 sobre el protocolo GZBO,
 * las preguntas del protocolo dieron 0,81–0,85 y una fuera de tema 0,79. Con
 * ese modelo el 0,15 no filtra nada. El piso se fija por variable, después de
 * calibrar con `scripts/calibrate-similarity.ts`, y se suma al umbral de la org
 * (gana el mayor), porque la org puede tener guardado un umbral del modelo viejo.
 */
export function similarityFloorFromEnv(env: Record<string, string | undefined> = process.env): number {
  const raw = env.EMBEDDING_MIN_SIMILARITY?.trim()
  if (!raw) return 0
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0 || value > 1) return 0
  return value
}

/** Idiomas soportados para mensajes de fallback. Default: 'en'. */
export type SupportedLanguage = 'en' | 'es'

export const INSUFFICIENT_EVIDENCE_MESSAGES: Record<SupportedLanguage, string> = {
  en: 'I do not have sufficient information in the available documents to answer this question.',
  es: 'No tengo información suficiente en los documentos disponibles para responder esta pregunta.',
}

/** Conservado por compatibilidad con código existente. */
export const INSUFFICIENT_EVIDENCE_MESSAGE = INSUFFICIENT_EVIDENCE_MESSAGES.en

// Indicadores morfológicos del español. La presencia de cualquiera de estos
// en la pregunta es señal suficiente sin necesidad de modelos externos.
const SPANISH_CHAR_PATTERN = /[¿¡ñÑáéíóúÁÉÍÓÚ]/
const SPANISH_WORD_PATTERN =
  /\b(qué|cuál|cómo|está|estás|para|tiene|tienen|son|las|los|del|una|por|con|que|es|se|en|no|hay|más|si|su|te|le|la|un|al|qué|dónde|cuándo|quién|quiénes)\b/i

/**
 * Detecta el idioma de la pregunta mediante heurística léxica ligera.
 * Sin dependencias externas; sin llamadas al LLM.
 * Default: 'en' cuando no hay señal clara de español.
 */
export function detectQuestionLanguage(question: string): SupportedLanguage {
  if (SPANISH_CHAR_PATTERN.test(question)) return 'es'
  if (SPANISH_WORD_PATTERN.test(question)) return 'es'
  return 'en'
}

/**
 * Devuelve el mensaje de insufficient_evidence en el idioma de la pregunta.
 * No llama al LLM.
 */
export function getInsufficientEvidenceMessage(question: string): string {
  return INSUFFICIENT_EVIDENCE_MESSAGES[detectQuestionLanguage(question)]
}

export interface EvidenceAssessment {
  hasEvidence: boolean
  /** Confianza preliminar derivada de la cantidad/calidad de la evidencia. */
  baselineConfidence: AnswerConfidence
}

/**
 * Filtra chunks por encima del umbral de similitud mínimo.
 * Llamar antes de assessEvidence para garantizar que solo se evalúan
 * chunks con score suficiente.
 */
export function filterByThreshold(
  retrieved: readonly RetrievedChunk[],
  threshold = MIN_SIMILARITY_THRESHOLD,
  floor = similarityFloorFromEnv(),
): RetrievedChunk[] {
  const effective = Math.max(threshold, floor)
  return retrieved.filter((c) => c.similarityScore >= effective)
}

/**
 * Decide si hay evidencia suficiente para invocar al LLM y con qué confianza
 * de base, en función de los chunks recuperados (ya filtrados por umbral).
 */
export function assessEvidence(retrieved: RetrievedChunk[]): EvidenceAssessment {
  if (retrieved.length < MIN_CHUNKS_FOR_ANSWER) {
    return { hasEvidence: false, baselineConfidence: 'insufficient_evidence' }
  }

  const top = retrieved[0]?.similarityScore ?? 0

  let baselineConfidence: AnswerConfidence = 'low'
  if (top >= 0.85 && retrieved.length >= 3) baselineConfidence = 'high'
  else if (top >= 0.8) baselineConfidence = 'medium'

  return { hasEvidence: true, baselineConfidence }
}

/**
 * Respuesta de fallback estándar cuando no hay evidencia.
 */
export function insufficientEvidenceAnswer(): {
  answer: string
  confidence: AnswerConfidence
} {
  return { answer: INSUFFICIENT_EVIDENCE_MESSAGE, confidence: 'insufficient_evidence' }
}
