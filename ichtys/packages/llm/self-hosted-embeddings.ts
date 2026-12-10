/**
 * Vectores propios (Fase 3, parte B): un servidor con la forma de la API de embeddings de OpenAI
 * (vLLM, Ollama, llama.cpp, TEI) que el centro controla.
 *
 * Mismas reglas que el modelo de lenguaje propio (self-hosted.ts):
 * - La dirección, el modelo y las dimensiones vienen SOLO de variables de entorno de la plataforma,
 *   sin valor por defecto. Nunca de las claves ni de los ajustes de una organización.
 * - La residencia NO se deduce de la dirección: por defecto es `external`, y la política
 *   `self-hosted-only` la bloquea. Solo el operador, bajo su responsabilidad, declara
 *   `SELF_HOSTED_EMBEDDING_RESIDENCY=self-hosted`.
 * - Es un servidor distinto del modelo de lenguaje (puede vivir en otra máquina), por eso tiene
 *   sus propias variables.
 * - Un modelo de vectores devuelve un largo fijo (p. ej. 1024 en multilingual-e5-large). El
 *   operador lo declara; solo se acepta ese largo exacto y se rellena con ceros hasta el del
 *   esquema. Cualquier otro largo se rechaza.
 */
import type { ProviderResidency } from './data-policy'
import { clean, parseSelfHostedBaseUrl } from './self-hosted'

type EnvLike = Readonly<Record<string, string | undefined>>

/** Largo máximo: el de la columna `chunks.embedding` (EMBEDDING_DIMENSIONS en @ichtys/db). */
export const SELF_HOSTED_EMBEDDING_MAX_DIMENSIONS = 1536

/** `e5`: prefijos `query: ` / `passage: ` (familia E5). `none`: texto tal cual. */
export type SelfHostedEmbeddingPrefix = 'e5' | 'none'

export interface SelfHostedEmbeddingConfig {
  baseUrl: string
  model: string
  apiKey: string | undefined
  /** Declarada por el operador; `external` si no dijo nada. */
  residency: ProviderResidency
  /** Largo del vector que devuelve el modelo, declarado por el operador. */
  dimensions: number
  /** Prefijos de tarea que exige el modelo, declarados por el operador (no se adivinan del nombre). */
  prefix: SelfHostedEmbeddingPrefix
}

export const SELF_HOSTED_EMBEDDING_ENV = {
  baseUrl: 'SELF_HOSTED_EMBEDDING_BASE_URL',
  model: 'SELF_HOSTED_EMBEDDING_MODEL',
  apiKey: 'SELF_HOSTED_EMBEDDING_API_KEY',
  residency: 'SELF_HOSTED_EMBEDDING_RESIDENCY',
  dimensions: 'SELF_HOSTED_EMBEDDING_DIMENSIONS',
  prefix: 'SELF_HOSTED_EMBEDDING_PREFIX',
} as const

/**
 * `null` si falta la dirección, el modelo o las dimensiones, si la dirección no es http(s) válida
 * o sin credenciales, o si las dimensiones no son un entero entre 1 y el largo de la columna.
 * Falla cerrado: nada se manda con una configuración a medias.
 */
export function getSelfHostedEmbeddingConfig(env: EnvLike = process.env): SelfHostedEmbeddingConfig | null {
  const baseUrl = parseSelfHostedBaseUrl(env[SELF_HOSTED_EMBEDDING_ENV.baseUrl])
  const model = clean(env[SELF_HOSTED_EMBEDDING_ENV.model])
  const rawDims = clean(env[SELF_HOSTED_EMBEDDING_ENV.dimensions])
  if (!baseUrl || !model || !rawDims) return null
  if (!/^\d+$/.test(rawDims)) return null
  const dimensions = Number.parseInt(rawDims, 10)
  if (dimensions < 1 || dimensions > SELF_HOSTED_EMBEDDING_MAX_DIMENSIONS) return null
  return {
    baseUrl,
    model,
    apiKey: clean(env[SELF_HOSTED_EMBEDDING_ENV.apiKey]),
    residency: clean(env[SELF_HOSTED_EMBEDDING_ENV.residency])?.toLowerCase() === 'self-hosted' ? 'self-hosted' : 'external',
    dimensions,
    prefix: clean(env[SELF_HOSTED_EMBEDDING_ENV.prefix])?.toLowerCase() === 'e5' ? 'e5' : 'none',
  }
}

export function getSelfHostedEmbeddingResidency(env: EnvLike = process.env): ProviderResidency {
  return getSelfHostedEmbeddingConfig(env)?.residency ?? 'external'
}
