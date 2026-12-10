/**
 * Modelo propio (Fase 3): un servidor con la forma de la API de chat de OpenAI (vLLM, Ollama,
 * llama.cpp, SGLang) que el centro controla.
 *
 * Reglas de diseño:
 * - La dirección y el modelo vienen SOLO de variables de entorno de la plataforma, sin valor por
 *   defecto. Nunca de las claves ni de los ajustes de una organización: aceptar una dirección que
 *   escribe un usuario sería un hueco (el servidor haría pedidos a donde le digan) y permitiría
 *   saltear la política de datos.
 * - La residencia NO se deduce de la dirección. Una GPU alquilada (RunPod y similares) es un
 *   tercero. Por defecto el proveedor se declara `external` y la política `self-hosted-only` lo
 *   bloquea. Solo el operador, bajo su responsabilidad, declara `SELF_HOSTED_LLM_RESIDENCY=self-hosted`.
 * - No se agrega a la lista de proveedores que puede elegir una organización: solo lo activa la
 *   política `self-hosted-only`.
 */
import type { ProviderResidency } from './data-policy'

type EnvLike = Readonly<Record<string, string | undefined>>

export interface SelfHostedConfig {
  baseUrl: string
  model: string
  apiKey: string | undefined
  /** Declarada por el operador; `external` si no dijo nada. */
  residency: ProviderResidency
  /** El operador declara que el modelo lee imágenes (necesario para `lab-read`). */
  vision: boolean
  /** Segundo modelo, distinto, para `lab-read-control`. */
  controlModel: string | undefined
}

export const SELF_HOSTED_ENV = {
  baseUrl: 'SELF_HOSTED_LLM_BASE_URL',
  model: 'SELF_HOSTED_LLM_MODEL',
  apiKey: 'SELF_HOSTED_LLM_API_KEY',
  residency: 'SELF_HOSTED_LLM_RESIDENCY',
  vision: 'SELF_HOSTED_LLM_VISION',
  controlModel: 'SELF_HOSTED_LLM_CONTROL_MODEL',
} as const

export function clean(v: string | undefined): string | undefined {
  const t = v?.trim()
  return t ? t : undefined
}

/**
 * Valida una dirección de servidor propio (compartida con los vectores propios): http(s) válida y
 * sin credenciales incrustadas. `null` si no cumple. Devuelve la dirección sin barra final.
 */
export function parseSelfHostedBaseUrl(raw: string | undefined): string | null {
  const value = clean(raw)
  if (!value) return null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  // Sin credenciales en la dirección: se perderían en los registros.
  if (url.username || url.password) return null
  return url.toString().replace(/\/+$/, '')
}

/** `null` si falta la dirección o el modelo, o si la dirección no es http(s) válida. */
export function getSelfHostedConfig(env: EnvLike = process.env): SelfHostedConfig | null {
  const baseUrl = parseSelfHostedBaseUrl(env[SELF_HOSTED_ENV.baseUrl])
  const model = clean(env[SELF_HOSTED_ENV.model])
  if (!baseUrl || !model) return null
  return {
    baseUrl,
    model,
    apiKey: clean(env[SELF_HOSTED_ENV.apiKey]),
    residency: clean(env[SELF_HOSTED_ENV.residency])?.toLowerCase() === 'self-hosted' ? 'self-hosted' : 'external',
    vision: clean(env[SELF_HOSTED_ENV.vision]) === '1',
    controlModel: clean(env[SELF_HOSTED_ENV.controlModel]),
  }
}

export function getSelfHostedResidency(env: EnvLike = process.env): ProviderResidency {
  return getSelfHostedConfig(env)?.residency ?? 'external'
}
