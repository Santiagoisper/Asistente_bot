import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createGroq } from '@ai-sdk/groq'
import { createOpenAI } from '@ai-sdk/openai'
import { assertLlmEgressAllowed, getSensitiveDataPolicy } from './data-policy'
import { getSelfHostedConfig } from './self-hosted'
import type { LanguageModel } from 'ai'
import { withAnthropicPromptCache } from './anthropic-cache'
import { resolveKeyForProvider } from './keys'
import type { OrgLlmApiKeys } from './keys'
import {
  PATIENT_DATA_PURPOSES,
  PROVIDERS_BY_PURPOSE,
  type LlmProviderId,
  type LlmProviderPreference,
  type LlmPurpose,
} from './types'

export type { OrgLlmApiKeys }

let warnedLegacyGlmDefault = false

/**
 * Modelo de Groq cuando no hay uno puesto por variable. El anterior
 * (`llama-3.3-70b-versatile`) fue retirado por Groq y respondía 404, con lo que
 * cualquier respaldo por Groq fallaba. Este se probó con la extracción de
 * especificaciones el 11/11/2026; por chat todavía no.
 */
const GROQ_DEFAULT_ANSWER_MODEL = 'openai/gpt-oss-120b'

export function getDefaultProviderPreference(): LlmProviderPreference {
  const env = process.env.LLM_PROVIDER?.toLowerCase().trim()
  if (env === 'anthropic' || env === 'claude') return 'anthropic'
  if (env === 'openai' || env === 'gpt') return 'openai'
  if (env === 'google' || env === 'gemini') return 'google'
  if (env === 'groq') return 'groq'
  // GLM salió del producto (E2E 2026-10-22): un LLM_PROVIDER=glm legado (fue
  // el que colgó el chat de prod en octubre) ya no puede revivirlo.
  if (env === 'glm' || env === 'openrouter') {
    if (!warnedLegacyGlmDefault) {
      warnedLegacyGlmDefault = true
      console.warn('[llm] LLM_PROVIDER=glm legado — GLM salió del producto; se usa anthropic.')
    }
    return 'anthropic'
  }
  return 'auto'
}

export function isProviderConfigured(
  provider: LlmProviderId,
  orgKeys?: OrgLlmApiKeys | null,
): boolean {
  // El modelo propio «está configurado» con dirección y modelo; la clave es opcional.
  if (provider === 'selfhosted') return getSelfHostedConfig() !== null
  return Boolean(resolveKeyForProvider(provider, orgKeys))
}

export function isAnthropicConfigured(orgKeys?: OrgLlmApiKeys | null): boolean {
  return isProviderConfigured('anthropic', orgKeys)
}

export function isOpenAiConfigured(orgKeys?: OrgLlmApiKeys | null): boolean {
  return isProviderConfigured('openai', orgKeys)
}

export function isGoogleConfigured(orgKeys?: OrgLlmApiKeys | null): boolean {
  return isProviderConfigured('google', orgKeys)
}

export function isGroqConfigured(orgKeys?: OrgLlmApiKeys | null): boolean {
  return isProviderConfigured('groq', orgKeys)
}

export function isGlmConfigured(orgKeys?: OrgLlmApiKeys | null): boolean {
  return isProviderConfigured('glm', orgKeys)
}

export function resolveProviderChain(
  preference?: LlmProviderPreference,
  purpose: LlmPurpose = 'answer',
): LlmProviderId[] {
  // Política «solo propio»: ningún dato sensible sale a un tercero, sin importar la preferencia
  // ni la clase de dato. Si el modelo propio no está configurado, `resolvePrimaryProvider` da null
  // y la función falla con un error claro; el dato no sale a otro lado.
  if (getSensitiveDataPolicy() === 'self-hosted-only') return ['selfhosted']
  // Datos de sujetos: el destino no depende de ninguna preferencia.
  if (PATIENT_DATA_PURPOSES.includes(purpose)) return [...PROVIDERS_BY_PURPOSE[purpose]]
  const resolved = preference ?? getDefaultProviderPreference()
  // 'auto' = los proveedores aprobados para esa clase de dato. Ya no es una
  // cadena de respaldo entre proveedores (ver PROVIDERS_BY_PURPOSE).
  if (resolved === 'auto') return [...PROVIDERS_BY_PURPOSE[purpose]]
  // Preferencia explícita (de la org o de LLM_PROVIDER) = cadena de 1, SIN
  // respaldo cruzado: los datos de una org solo van al proveedor que eligió
  // — decisión de tratamiento de datos del Foreman 2026-10-22, ver
  // docs/ALPHI-ARCHITECT-ADR-modelos-anthropic.md. El anti-cuelgue no es la
  // cadena: es el timeout propio (LLM_CALL_TIMEOUT_MS y timeouts de stream)
  // con error claro en español — LLM_PROVIDER=glm colgó el chat 300 s en
  // producción, pero la solución fue el timeout, no mezclar proveedores.
  return [resolved]
}

export function resolvePrimaryProvider(
  preference?: LlmProviderPreference,
  orgKeys?: OrgLlmApiKeys | null,
): LlmProviderId | null {
  for (const provider of resolveProviderChain(preference)) {
    if (isProviderConfigured(provider, orgKeys)) return provider
  }
  return null
}

export function getModel(
  purpose: LlmPurpose = 'answer',
  orgKeys?: OrgLlmApiKeys | null,
): LanguageModel {
  const provider = resolvePrimaryProvider('auto', orgKeys)
  if (!provider) {
    throw new Error('No hay proveedor LLM configurado para esta organización.')
  }
  return createLanguageModel(provider, purpose, orgKeys)
}

export function getModelId(provider: LlmProviderId, purpose: LlmPurpose): string {
  switch (provider) {
    case 'selfhosted': {
      const cfg = getSelfHostedConfig()
      if (!cfg) throw new Error('Modelo propio sin configurar: falta SELF_HOSTED_LLM_BASE_URL o SELF_HOSTED_LLM_MODEL.')
      // Solo `answer` tiene evidencia medida (banco de modelos, 10/12/2026). Los demás usos
      // funcionan con el mismo modelo pero NO están validados: ver docs/evals/MODEL-BENCH.md.
      if (purpose === 'lab-read' || purpose === 'lab-read-control') {
        if (!cfg.vision) {
          throw new Error(`El modelo propio no está declarado como lector de imágenes (SELF_HOSTED_LLM_VISION=1): «${purpose}» no se puede ejecutar.`)
        }
        if (purpose === 'lab-read-control') {
          if (!cfg.controlModel || cfg.controlModel === cfg.model) {
            throw new Error('La segunda lectura de laboratorio exige un modelo propio distinto (SELF_HOSTED_LLM_CONTROL_MODEL).')
          }
          return cfg.controlModel
        }
      }
      return cfg.model
    }
    case 'anthropic':
      // Los claude-*-5-5 rechazan `temperature` y tool_choice "tool"/"any", que
      // ai@4 + @ai-sdk/anthropic@1 envían siempre (verificado en prod 2026-10-22):
      // los defaults quedan en 4.x hasta migrar a AI SDK 5. Override por env.
      if (purpose === 'lab-read') return process.env.LAB_READ_MODEL ?? 'claude-sonnet-4-6'
      // Otro modelo que la lectura principal, para que las dos no repitan el mismo error.
      if (purpose === 'lab-read-control') return process.env.LAB_READ_CONTROL_MODEL ?? 'claude-opus-4-6'
      if (purpose === 'title') {
        return process.env.TITLE_MODEL ?? 'claude-haiku-4-5'
      }
      // Mismo modelo que la extracción de hechos, con variable propia para poder
      // cambiarlo sin tocar la otra. Los otros proveedores no están aprobados para
      // esta clase (`PROVIDERS_BY_PURPOSE`): si alguna vez se aprueban, se decide acá.
      if (purpose === 'consulta-draft') return process.env.CONSULTA_DRAFT_MODEL ?? 'claude-sonnet-4-6'
      if (purpose === 'clinical-extract') {
        return process.env.CLINICAL_EXTRACTION_MODEL ?? 'claude-sonnet-4-6'
      }
      if (purpose === 'spec') return process.env.SPEC_EXTRACTION_MODEL ?? 'claude-opus-4-6'
      return process.env.ANSWER_MODEL ?? 'claude-sonnet-4-6'
    case 'openai':
      if (purpose === 'lab-read' || purpose === 'lab-read-control') return process.env.OPENAI_LAB_READ_MODEL ?? 'gpt-4o'
      if (purpose === 'title' || purpose === 'clinical-extract') {
        return process.env.OPENAI_TITLE_MODEL ?? 'gpt-4o-mini'
      }
      if (purpose === 'spec') {
        return process.env.SPEC_EXTRACTION_MODEL_OPENAI ?? process.env.OPENAI_ANSWER_MODEL ?? 'gpt-4o'
      }
      return process.env.OPENAI_ANSWER_MODEL ?? process.env.ANSWER_MODEL_OPENAI ?? 'gpt-4o'
    case 'google':
      if (purpose === 'lab-read' || purpose === 'lab-read-control') return process.env.GOOGLE_LAB_READ_MODEL ?? 'gemini-2.0-flash'
      if (purpose === 'title' || purpose === 'clinical-extract') {
        return process.env.GOOGLE_TITLE_MODEL ?? process.env.GEMINI_TITLE_MODEL ?? 'gemini-2.0-flash'
      }
      if (purpose === 'spec') {
        return (
          process.env.SPEC_EXTRACTION_MODEL_GEMINI ??
          process.env.GEMINI_ANSWER_MODEL ??
          'gemini-2.0-flash'
        )
      }
      return process.env.GEMINI_ANSWER_MODEL ?? process.env.GOOGLE_ANSWER_MODEL ?? 'gemini-2.0-flash'
    case 'groq':
      if (purpose === 'title' || purpose === 'clinical-extract') {
        return process.env.GROQ_TITLE_MODEL ?? 'llama-3.1-8b-instant'
      }
      if (purpose === 'spec') {
        return process.env.SPEC_EXTRACTION_MODEL_GROQ ?? process.env.GROQ_ANSWER_MODEL ?? GROQ_DEFAULT_ANSWER_MODEL
      }
      return process.env.GROQ_ANSWER_MODEL ?? GROQ_DEFAULT_ANSWER_MODEL
    case 'glm':
      if (purpose === 'title' || purpose === 'clinical-extract') {
        return process.env.GLM_TITLE_MODEL ?? process.env.GLM_MODEL ?? 'z-ai/glm-5.2'
      }
      if (purpose === 'spec') {
        return process.env.SPEC_EXTRACTION_MODEL_GLM ?? process.env.GLM_MODEL ?? 'z-ai/glm-5.2'
      }
      return process.env.GLM_ANSWER_MODEL ?? process.env.GLM_MODEL ?? 'z-ai/glm-5.2'
  }
}

export function createLanguageModel(
  provider: LlmProviderId,
  purpose: LlmPurpose,
  orgKeys?: OrgLlmApiKeys | null,
): LanguageModel {
  // Punto de salida único de los datos hacia un modelo: la política se aplica acá, antes de
  // resolver la clave o crear el cliente, para que ni una preferencia ni una clave de la
  // organización puedan saltearla.
  assertLlmEgressAllowed(purpose, provider)
  const modelId = getModelId(provider, purpose)
  const apiKey = resolveKeyForProvider(provider, orgKeys)

  switch (provider) {
    case 'anthropic': {
      const anthropic = createAnthropic({
        apiKey,
        // Prompt caching del system prompt (ver anthropic-cache.ts).
        fetch: withAnthropicPromptCache(),
      })
      return anthropic(modelId)
    }
    case 'openai': {
      const openai = createOpenAI({ apiKey })
      // Paso 1 (A7): .chat() explícito para seguir en Chat Completions — el
      // default del provider pasó a la Responses API en el SDK 5.0.
      return openai.chat(modelId)
    }
    case 'google': {
      const google = createGoogleGenerativeAI({ apiKey })
      return google(modelId)
    }
    case 'groq': {
      const groq = createGroq({ apiKey })
      return groq(modelId)
    }
    case 'selfhosted': {
      const cfg = getSelfHostedConfig()
      if (!cfg) throw new Error('Modelo propio sin configurar: falta SELF_HOSTED_LLM_BASE_URL o SELF_HOSTED_LLM_MODEL.')
      // Chat Completions, igual que `glm`. Sin clave, el SDK exige un texto: se usa un marcador.
      return createOpenAI({ apiKey: cfg.apiKey ?? 'sin-clave', baseURL: cfg.baseUrl }).chat(modelId)
    }
    case 'glm': {
      const openrouter = createOpenAI({
        apiKey,
        baseURL: 'https://openrouter.ai/api/v1',
      })
      // Paso 1 (A7): .chat() explícito — mismo motivo que openai (Chat
      // Completions, no la Responses API del default nuevo).
      return openrouter.chat(modelId)
    }
  }
}

export function providerLabel(provider: LlmProviderId): string {
  switch (provider) {
    case 'anthropic':
      return 'Claude'
    case 'openai':
      return 'OpenAI'
    case 'google':
      return 'Gemini'
    case 'groq':
      return 'Groq'
    case 'glm':
      return 'GLM (OpenRouter)'
    case 'selfhosted':
      return 'Modelo propio'
  }
}

export const BILLING_URLS: Record<LlmProviderId, string> = {
  anthropic: 'https://console.anthropic.com/settings/billing',
  openai: 'https://platform.openai.com/settings/organization/billing',
  google: 'https://aistudio.google.com/apikey',
  groq: 'https://console.groq.com/settings/billing',
  glm: 'https://openrouter.ai/settings/credits',
  // El modelo propio no se factura por un proveedor: no hay página de pago.
  selfhosted: '',
}
