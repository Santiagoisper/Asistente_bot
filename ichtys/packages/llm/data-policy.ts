import { getSelfHostedResidency } from './self-hosted'
import { getSelfHostedEmbeddingResidency } from './self-hosted-embeddings'
import type { LlmProviderId, LlmPurpose } from './types'

/**
 * Política de salida de datos sensibles.
 *
 * Alphi maneja protocolos, contratos, consultas, evoluciones e informes de laboratorio. Un
 * centro puede exigir que nada de eso salga de su control. Esta política es el interruptor
 * de esa exigencia, y vive en un solo lugar para poder auditarla.
 *
 * - `cloud-allowed` (por defecto): comportamiento actual. Cada clase de dato va al proveedor
 *   que fija `PROVIDERS_BY_PURPOSE`.
 * - `self-hosted-only`: ningún dato sensible sale a un proveedor externo. Si no hay un
 *   destino propio configurado, la función falla con un error claro y no sale nada.
 *
 * ENCENDERLA HOY APAGA LA IA. Todavía no existe ningún proveedor `self-hosted`
 * (`PROVIDER_RESIDENCY`), así que con `self-hosted-only` el asistente, la extracción de
 * protocolos, la lectura de laboratorios y la consulta asistida dejan de responder hasta que
 * se integre el adaptador de modelo propio (Fase 3 del plan). Encenderla en producción es
 * una decisión de Santiago, no un efecto de integrar este cambio.
 *
 * Mientras la política esté en `cloud-allowed`, ningún documento ni página puede afirmar que
 * «los datos no salen» (R11 de docs/compliance/REGULATORY-BASELINE.md).
 */
export type SensitiveDataPolicy = 'cloud-allowed' | 'self-hosted-only'

type EnvLike = Readonly<Record<string, string | undefined>>

export const SENSITIVE_DATA_POLICY_ENV = 'SENSITIVE_DATA_POLICY'

/**
 * `sensitive`: lleva datos de sujetos, o texto confidencial del patrocinador (protocolos,
 * contratos, guías), o mezcla de ambos. Un dato mixto se trata como sensible.
 * `general`: no lleva nada de lo anterior. Hoy ningún uso entra acá: el título de una
 * conversación lleva el primer mensaje y la respuesta del asistente lleva fragmentos del
 * protocolo, así que ninguno es general.
 */
export type DataClass = 'sensitive' | 'general'

/**
 * Dónde corre el modelo. `external`: un tercero (Anthropic, OpenAI, Google, Groq, OpenRouter).
 * `self-hosted`: en servidores que controla el centro. Está reservado para la Fase 3.
 * La residencia no se deduce de la dirección configurada: una `baseURL` puede apuntar a una
 * nube. Cuando exista un proveedor propio, se declara acá de forma explícita.
 */
export type ProviderResidency = 'external' | 'self-hosted'

/** Exhaustivo a propósito: un propósito nuevo sin clase rompe el typecheck. */
export const DATA_CLASS_BY_PURPOSE: Record<LlmPurpose, DataClass> = {
  'clinical-extract': 'sensitive',
  'lab-read': 'sensitive',
  'lab-read-control': 'sensitive',
  'consulta-draft': 'sensitive',
  answer: 'sensitive',
  title: 'sensitive',
  spec: 'sensitive',
}

/** Los vectores de búsqueda llevan el texto de los documentos y de las preguntas. */
export const EMBEDDING_DATA_CLASS: DataClass = 'sensitive'

/** Exhaustivo a propósito: un proveedor nuevo tiene que declarar su residencia. */
export const PROVIDER_RESIDENCY: Record<LlmProviderId, ProviderResidency> = {
  anthropic: 'external',
  openai: 'external',
  google: 'external',
  groq: 'external',
  glm: 'external',
  // Valor estático = el más estricto. La residencia real del modelo propio la declara el operador
  // (`resolveProviderResidency`), nunca se deduce de la dirección.
  selfhosted: 'external',
}

/** Residencia efectiva de un proveedor. Solo el modelo propio puede salir de `external`, y solo por declaración del operador. */
export function resolveProviderResidency(provider: LlmProviderId, env: EnvLike = process.env): ProviderResidency {
  if (provider === 'selfhosted') return getSelfHostedResidency(env)
  return PROVIDER_RESIDENCY[provider]
}

/** Los proveedores de vectores de terceros (OpenAI, Google, Groq) son externos. */
export const EMBEDDING_PROVIDER_RESIDENCY: ProviderResidency = 'external'

/**
 * Residencia efectiva de un proveedor de vectores. Solo `selfhosted` puede salir de `external`, y
 * solo por declaración del operador; cualquier otro nombre (incluso uno desconocido) es externo.
 */
export function resolveEmbeddingResidency(provider: string, env: EnvLike = process.env): ProviderResidency {
  if (provider === 'selfhosted') return getSelfHostedEmbeddingResidency(env)
  return EMBEDDING_PROVIDER_RESIDENCY
}

/**
 * Valor no reconocido = la más estricta. Una errata en la variable no debe abrir la puerta.
 * Sin definir = `cloud-allowed`, que es el comportamiento que ya tenía el sistema.
 */
export function getSensitiveDataPolicy(env: EnvLike = process.env): SensitiveDataPolicy {
  const raw = env[SENSITIVE_DATA_POLICY_ENV]?.trim().toLowerCase()
  if (raw === undefined || raw === '' || raw === 'cloud-allowed') return 'cloud-allowed'
  return 'self-hosted-only'
}

export class SensitiveDataEgressError extends Error {
  readonly dataClass: DataClass
  readonly surface: string
  readonly provider: string
  readonly policy: SensitiveDataPolicy

  constructor(input: { dataClass: DataClass; surface: string; provider: string; policy: SensitiveDataPolicy }) {
    super(
      `Bloqueado por la política de datos: «${input.surface}» lleva datos sensibles y el proveedor «${input.provider}» es externo. ` +
        `La instalación está en ${SENSITIVE_DATA_POLICY_ENV}=${input.policy}; no se envió nada.`,
    )
    this.name = 'SensitiveDataEgressError'
    this.dataClass = input.dataClass
    this.surface = input.surface
    this.provider = input.provider
    this.policy = input.policy
  }
}

/**
 * Se llama justo antes de crear el cliente que habla con el proveedor, en cada punto de salida.
 * `surface` es el nombre del uso (un propósito, o `embeddings`) y solo sirve para el diagnóstico.
 */
export function assertEgressAllowed(input: {
  surface: string
  provider: string
  dataClass: DataClass
  residency: ProviderResidency
  env?: EnvLike
}): void {
  const policy = getSensitiveDataPolicy(input.env)
  if (policy === 'cloud-allowed') return
  if (input.dataClass === 'general') return
  if (input.residency === 'self-hosted') return
  throw new SensitiveDataEgressError({
    dataClass: input.dataClass,
    surface: input.surface,
    provider: input.provider,
    policy,
  })
}

/** Atajo para los usos con modelo de lenguaje. */
export function assertLlmEgressAllowed(purpose: LlmPurpose, provider: LlmProviderId, env?: EnvLike): void {
  assertEgressAllowed({
    surface: purpose,
    provider,
    dataClass: DATA_CLASS_BY_PURPOSE[purpose],
    residency: resolveProviderResidency(provider, env ?? process.env),
    env,
  })
}

/** Atajo para los vectores de búsqueda. */
export function assertEmbeddingEgressAllowed(provider: string, env?: EnvLike): void {
  assertEgressAllowed({
    surface: 'embeddings',
    provider,
    dataClass: EMBEDDING_DATA_CLASS,
    residency: resolveEmbeddingResidency(provider, env ?? process.env),
    env,
  })
}
