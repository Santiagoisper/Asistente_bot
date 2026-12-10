import { getSelfHostedConfig } from './self-hosted'
import type { LlmProviderId } from './types'

export type OrgLlmKeyProvider = 'anthropic' | 'openai' | 'google' | 'groq' | 'openrouter'

export type OrgLlmApiKeys = Partial<Record<OrgLlmKeyProvider, string>>

// `null`: el proveedor no usa claves de organización (el modelo propio se configura solo en la plataforma).
const PROVIDER_TO_KEY: Record<LlmProviderId, OrgLlmKeyProvider | null> = {
  anthropic: 'anthropic',
  openai: 'openai',
  google: 'google',
  groq: 'groq',
  glm: 'openrouter',
  selfhosted: null,
}

export function resolveKeyForProvider(
  provider: LlmProviderId,
  orgKeys?: OrgLlmApiKeys | null,
): string | undefined {
  const keyName = PROVIDER_TO_KEY[provider]
  const orgKey = keyName ? orgKeys?.[keyName]?.trim() : undefined
  if (orgKey) return orgKey

  switch (provider) {
    case 'anthropic':
      return process.env.ANTHROPIC_API_KEY?.trim() || undefined
    case 'openai':
      return process.env.OPENAI_API_KEY?.trim() || undefined
    case 'google':
      return (
        process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ||
        process.env.GOOGLE_API_KEY?.trim() ||
        undefined
      )
    case 'groq':
      return process.env.GROQ_API_KEY?.trim() || undefined
    case 'glm':
      return process.env.OPENROUTER_API_KEY?.trim() || undefined
    case 'selfhosted':
      // Un servidor propio puede no pedir clave; «configurado» se decide por la dirección y el modelo.
      return getSelfHostedConfig()?.apiKey
  }
}

export function getKeySourceForProvider(
  provider: LlmProviderId,
  orgKeys?: OrgLlmApiKeys | null,
): 'org' | 'platform' | 'none' {
  if (provider === 'selfhosted') return getSelfHostedConfig() ? 'platform' : 'none'
  const keyName = PROVIDER_TO_KEY[provider]
  if (keyName && orgKeys?.[keyName]?.trim()) return 'org'
  if (resolveKeyForProvider(provider, null)) return 'platform'
  return 'none'
}
