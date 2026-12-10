/**
 * Configuración del proveedor de embeddings (Groq, OpenAI, Google o un servidor propio).
 *
 * Groq: nomic-embed-text-v1_5 vía API OpenAI-compatible (768 dims).
 * OpenAI: text-embedding-3-small (1536 dims).
 *
 * Vectores más chicos se rellenan con ceros hasta EMBEDDING_DIMENSIONS del
 * schema — la similitud coseno se conserva con padding simétrico.
 */

import { getSelfHostedEmbeddingConfig, getSensitiveDataPolicy } from '@ichtys/llm'

export type EmbeddingProvider = 'groq' | 'openai' | 'google' | 'selfhosted'

export const GROQ_EMBEDDING_BASE_URL = 'https://api.groq.com/openai/v1'
export const GROQ_EMBEDDING_MODEL = 'nomic-embed-text-v1_5'
export const OPENAI_EMBEDDING_MODEL = 'text-embedding-3-small'
// Google Gemini vía su endpoint compatible con OpenAI. Soporta pedir 1536 dims
// (= EMBEDDING_DIMENSIONS), así que no necesita padding.
export const GOOGLE_EMBEDDING_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/'
export const GOOGLE_EMBEDDING_MODEL = 'gemini-embedding-001'

export function resolveEmbeddingProvider(): EmbeddingProvider {
  const explicit = process.env.EMBEDDING_PROVIDER?.trim().toLowerCase()
  // Una elección explícita manda, incluso bajo la política: si es un proveedor externo, el guardia
  // de salida la bloquea con un error claro en vez de cambiarla en silencio.
  if (explicit === 'groq' || explicit === 'openai' || explicit === 'google' || explicit === 'selfhosted') return explicit
  // Con `self-hosted-only` el único destino posible es el propio (no depende de qué claves haya).
  if (getSensitiveDataPolicy() === 'self-hosted-only') return 'selfhosted'
  // Groq va último: retiró nomic-embed-text-v1_5 (2026); muchos proyectos tienen varias keys.
  if (process.env.OPENAI_API_KEY?.trim()) return 'openai'
  if (process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()) return 'google'
  if (process.env.GROQ_API_KEY?.trim()) return 'groq'
  return 'openai'
}

export function getEmbeddingModel(): string {
  // El servidor propio declara su modelo; EMBEDDING_MODEL no lo pisa.
  if (resolveEmbeddingProvider() === 'selfhosted') return getSelfHostedEmbeddingConfig()?.model ?? 'selfhosted-unconfigured'
  const configured = process.env.EMBEDDING_MODEL?.trim()
  if (configured) return configured
  switch (resolveEmbeddingProvider()) {
    case 'groq':
      return GROQ_EMBEDDING_MODEL
    case 'google':
      return GOOGLE_EMBEDDING_MODEL
    default:
      return OPENAI_EMBEDDING_MODEL
  }
}

/**
 * Identifica el espacio vectorial en uso. Embeddings de distinto proveedor o modelo
 * NO son comparables entre sí: no se deben mezclar en un mismo documento.
 */
export function getEmbeddingFingerprint(): string {
  return `${resolveEmbeddingProvider()}:${getEmbeddingModel()}:${getEmbeddingBaseUrl() ?? 'default'}`
}

export function getEmbeddingApiKey(): string | null {
  switch (resolveEmbeddingProvider()) {
    case 'groq':
      return process.env.GROQ_API_KEY?.trim() || null
    case 'google':
      return process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() || null
    case 'selfhosted':
      return getSelfHostedEmbeddingConfig()?.apiKey ?? null
    default:
      return process.env.OPENAI_API_KEY?.trim() || null
  }
}

export function getEmbeddingBaseUrl(): string | undefined {
  // Solo la dirección declarada por el operador: nunca EMBEDDING_BASE_URL ni nada de una organización.
  if (resolveEmbeddingProvider() === 'selfhosted') return getSelfHostedEmbeddingConfig()?.baseUrl
  const configured = process.env.EMBEDDING_BASE_URL?.trim()
  if (configured) return configured
  switch (resolveEmbeddingProvider()) {
    case 'groq':
      return GROQ_EMBEDDING_BASE_URL
    case 'google':
      return GOOGLE_EMBEDDING_BASE_URL
    default:
      return undefined
  }
}

/**
 * Prefijos de tarea para retrieval. Nomic en Groq usa `search_query:` / `search_document:`; el servidor
 * propio usa `query:` / `passage:` (E5) solo si el operador lo declaró (no se adivina del nombre del modelo).
 */
export function formatEmbeddingInput(text: string, task: 'document' | 'query'): string {
  const provider = resolveEmbeddingProvider()
  if (provider === 'groq') return task === 'query' ? `search_query: ${text}` : `search_document: ${text}`
  if (provider === 'selfhosted' && getSelfHostedEmbeddingConfig()?.prefix === 'e5') {
    return task === 'query' ? `query: ${text}` : `passage: ${text}`
  }
  return text
}
