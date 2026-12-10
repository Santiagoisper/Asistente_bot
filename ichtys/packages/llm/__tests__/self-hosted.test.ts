import { afterEach, describe, expect, it } from 'vitest'
import { assertLlmEgressAllowed, resolveProviderResidency, SensitiveDataEgressError } from '../data-policy'
import { getSelfHostedConfig } from '../self-hosted'
import { createLanguageModel, getModelId, isProviderConfigured, resolveProviderChain } from '../provider'
import { PROVIDERS_BY_PURPOSE, type LlmPurpose } from '../types'

const PURPOSES = Object.keys(PROVIDERS_BY_PURPOSE) as LlmPurpose[]
const KEYS = [
  'SENSITIVE_DATA_POLICY',
  'SELF_HOSTED_LLM_BASE_URL',
  'SELF_HOSTED_LLM_MODEL',
  'SELF_HOSTED_LLM_API_KEY',
  'SELF_HOSTED_LLM_RESIDENCY',
  'SELF_HOSTED_LLM_VISION',
  'SELF_HOSTED_LLM_CONTROL_MODEL',
  'LLM_PROVIDER',
]
const saved: Record<string, string | undefined> = {}
for (const k of KEYS) saved[k] = process.env[k]
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
})
function setOwn(extra: Record<string, string> = {}) {
  process.env.SELF_HOSTED_LLM_BASE_URL = 'https://llm.centro.example/v1'
  process.env.SELF_HOSTED_LLM_MODEL = 'gpt-oss-20b'
  for (const [k, v] of Object.entries(extra)) process.env[k] = v
}

describe('modelo propio: apagado por defecto', () => {
  it('sin política, ninguna clase de dato ni preferencia cambia de destino', () => {
    delete process.env.SENSITIVE_DATA_POLICY
    setOwn() // aunque esté configurado
    for (const p of PURPOSES) {
      expect(resolveProviderChain('auto', p)).toEqual([...PROVIDERS_BY_PURPOSE[p]])
      expect(resolveProviderChain(undefined, p)).not.toContain('selfhosted')
    }
  })
  it('PROVIDERS_BY_PURPOSE no incluye al modelo propio', () => {
    for (const p of PURPOSES) expect(PROVIDERS_BY_PURPOSE[p]).not.toContain('selfhosted')
  })
})

describe('configuración', () => {
  it('sin dirección o sin modelo no está configurado', () => {
    expect(getSelfHostedConfig({})).toBeNull()
    expect(getSelfHostedConfig({ SELF_HOSTED_LLM_BASE_URL: 'https://x/v1' })).toBeNull()
    expect(getSelfHostedConfig({ SELF_HOSTED_LLM_MODEL: 'm' })).toBeNull()
  })
  it('rechaza direcciones que no son http(s) o llevan credenciales', () => {
    for (const u of ['file:///etc/passwd', 'ftp://x/v1', 'no es una url', 'https://u:p@x/v1']) {
      expect(getSelfHostedConfig({ SELF_HOSTED_LLM_BASE_URL: u, SELF_HOSTED_LLM_MODEL: 'm' })).toBeNull()
    }
  })
  it('la residencia es external salvo declaración exacta del operador', () => {
    const base = { SELF_HOSTED_LLM_BASE_URL: 'https://x/v1', SELF_HOSTED_LLM_MODEL: 'm' }
    expect(getSelfHostedConfig(base)?.residency).toBe('external')
    expect(getSelfHostedConfig({ ...base, SELF_HOSTED_LLM_RESIDENCY: 'sí' })?.residency).toBe('external')
    expect(getSelfHostedConfig({ ...base, SELF_HOSTED_LLM_RESIDENCY: 'self-hosted' })?.residency).toBe('self-hosted')
  })
  it('una organización no puede aportar la dirección ni la clave', () => {
    setOwn()
    expect(isProviderConfigured('selfhosted', { openai: 'sk-x', anthropic: 'sk-y' })).toBe(true)
    delete process.env.SELF_HOSTED_LLM_BASE_URL
    expect(isProviderConfigured('selfhosted', { openai: 'sk-x' })).toBe(false)
  })
})

describe('política self-hosted-only', () => {
  it('todo va al modelo propio, sin importar la preferencia', () => {
    process.env.SENSITIVE_DATA_POLICY = 'self-hosted-only'
    for (const p of PURPOSES) {
      expect(resolveProviderChain('auto', p)).toEqual(['selfhosted'])
      expect(resolveProviderChain('openai', p)).toEqual(['selfhosted'])
    }
  })
  it('con residencia no declarada (p. ej. GPU alquilada) el dato NO pasa', () => {
    process.env.SENSITIVE_DATA_POLICY = 'self-hosted-only'
    setOwn()
    expect(resolveProviderResidency('selfhosted')).toBe('external')
    expect(() => createLanguageModel('selfhosted', 'answer')).toThrow(SensitiveDataEgressError)
    expect(() => assertLlmEgressAllowed('answer', 'selfhosted')).toThrow(/Bloqueado por la política/)
  })
  it('con residencia declarada por el operador, pasa y crea el modelo', () => {
    process.env.SENSITIVE_DATA_POLICY = 'self-hosted-only'
    setOwn({ SELF_HOSTED_LLM_RESIDENCY: 'self-hosted' })
    expect(() => createLanguageModel('selfhosted', 'answer')).not.toThrow()
  })
  it('los proveedores externos siguen bloqueados', () => {
    process.env.SENSITIVE_DATA_POLICY = 'self-hosted-only'
    setOwn({ SELF_HOSTED_LLM_RESIDENCY: 'self-hosted' })
    expect(() => assertLlmEgressAllowed('answer', 'anthropic')).toThrow(SensitiveDataEgressError)
  })
})

describe('capacidades no validadas', () => {
  it('las imágenes fallan con mensaje claro si no se declara visión', () => {
    setOwn()
    expect(() => getModelId('selfhosted', 'lab-read')).toThrow(/imágenes/)
    expect(() => getModelId('selfhosted', 'lab-read-control')).toThrow(/imágenes/)
  })
  it('la segunda lectura exige un modelo distinto', () => {
    setOwn({ SELF_HOSTED_LLM_VISION: '1' })
    expect(getModelId('selfhosted', 'lab-read')).toBe('gpt-oss-20b')
    expect(() => getModelId('selfhosted', 'lab-read-control')).toThrow(/distinto/)
    process.env.SELF_HOSTED_LLM_CONTROL_MODEL = 'gpt-oss-20b'
    expect(() => getModelId('selfhosted', 'lab-read-control')).toThrow(/distinto/)
    process.env.SELF_HOSTED_LLM_CONTROL_MODEL = 'otro-modelo'
    expect(getModelId('selfhosted', 'lab-read-control')).toBe('otro-modelo')
  })
})
