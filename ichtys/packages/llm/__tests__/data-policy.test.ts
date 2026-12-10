import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DATA_CLASS_BY_PURPOSE,
  PROVIDER_RESIDENCY,
  SensitiveDataEgressError,
  assertEgressAllowed,
  getSensitiveDataPolicy,
} from '../data-policy'
import { createLanguageModel, resolveProviderChain } from '../provider'
import { runWithLlmFallback } from '../fallback'
import { PROVIDERS_BY_PURPOSE, type LlmProviderId, type LlmPurpose } from '../types'

/**
 * Política «lo sensible no sale» (Fase 1). Cada rechazo se afirma por su causa exacta: el tipo de
 * error, la clase de dato, la superficie y el proveedor. Un `throw` cualquiera no alcanza porque
 * sin clave también se lanza. Además `fetch` es un espía que debe quedar sin llamadas.
 */
const fetchSpy = vi.fn()
const PURPOSES = Object.keys(DATA_CLASS_BY_PURPOSE) as LlmPurpose[]
const PROVIDERS = Object.keys(PROVIDER_RESIDENCY) as LlmProviderId[]

beforeEach(() => {
  vi.stubGlobal('fetch', fetchSpy)
  fetchSpy.mockReset()
  for (const k of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY']) {
    vi.stubEnv(k, 'clave-sintetica-de-prueba')
  }
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

function captureEgress(fn: () => unknown): SensitiveDataEgressError {
  try {
    fn()
  } catch (err) {
    expect(err).toBeInstanceOf(SensitiveDataEgressError)
    return err as SensitiveDataEgressError
  }
  throw new Error('se esperaba SensitiveDataEgressError y no se lanzó nada')
}

describe('getSensitiveDataPolicy', () => {
  it('sin definir o vacío: cloud-allowed (comportamiento actual)', () => {
    expect(getSensitiveDataPolicy({})).toBe('cloud-allowed')
    expect(getSensitiveDataPolicy({ SENSITIVE_DATA_POLICY: '' })).toBe('cloud-allowed')
    expect(getSensitiveDataPolicy({ SENSITIVE_DATA_POLICY: 'cloud-allowed' })).toBe('cloud-allowed')
  })
  it('self-hosted-only, y cualquier valor desconocido (errata) cae en la más estricta', () => {
    expect(getSensitiveDataPolicy({ SENSITIVE_DATA_POLICY: 'self-hosted-only' })).toBe('self-hosted-only')
    expect(getSensitiveDataPolicy({ SENSITIVE_DATA_POLICY: ' SELF-HOSTED-ONLY ' })).toBe('self-hosted-only')
    expect(getSensitiveDataPolicy({ SENSITIVE_DATA_POLICY: 'self-hosted' })).toBe('self-hosted-only')
    expect(getSensitiveDataPolicy({ SENSITIVE_DATA_POLICY: 'cloud' })).toBe('self-hosted-only')
  })
})

describe('clasificación', () => {
  it('hoy todos los propósitos son sensibles y todos los proveedores son externos (clase general vacía)', () => {
    for (const p of PURPOSES) expect(DATA_CLASS_BY_PURPOSE[p]).toBe('sensitive')
    for (const id of PROVIDERS) expect(PROVIDER_RESIDENCY[id]).toBe('external')
  })
  it('cada destino que fija la tabla de propósitos tiene residencia declarada', () => {
    for (const p of PURPOSES) for (const id of PROVIDERS_BY_PURPOSE[p]) expect(PROVIDER_RESIDENCY[id]).toBeDefined()
  })
})

describe('createLanguageModel con SENSITIVE_DATA_POLICY=self-hosted-only', () => {
  beforeEach(() => vi.stubEnv('SENSITIVE_DATA_POLICY', 'self-hosted-only'))

  for (const purpose of PURPOSES) {
    for (const provider of PROVIDERS) {
      it(`${purpose} → ${provider}: rechaza por política, con clave presente y sin red`, () => {
        const err = captureEgress(() => createLanguageModel(provider, purpose, { [provider]: 'clave-de-la-organizacion' } as never))
        expect(err.dataClass).toBe('sensitive')
        expect(err.surface).toBe(purpose)
        expect(err.provider).toBe(provider)
        expect(err.policy).toBe('self-hosted-only')
        expect(fetchSpy).not.toHaveBeenCalled()
      })
    }
  }

  it('la clave de la organización no habilita la salida', () => {
    const err = captureEgress(() => createLanguageModel('openai', 'answer', { openai: 'sk-de-la-organizacion' } as never))
    expect(err.provider).toBe('openai')
  })

  it('una preferencia explícita de la organización o de la instalación no abre otro destino', () => {
    for (const purpose of ['answer', 'title', 'spec'] as const) {
      for (const pref of ['openai', 'google', 'groq', 'glm', 'auto'] as const) {
        for (const provider of resolveProviderChain(pref, purpose)) {
          captureEgress(() => createLanguageModel(provider, purpose))
        }
      }
    }
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('el orquestador falla con el error de política y no cae a otro proveedor', async () => {
    const run = vi.fn()
    // Con la política encendida el destino es solo el modelo propio: sin configurar, falla cerrado.
    await expect(runWithLlmFallback({ purpose: 'answer', providerPreference: 'openai' }, run)).rejects.toThrow(
      /modelo propio/,
    )
    expect(run).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

describe('createLanguageModel con la política por defecto', () => {
  it('cloud-allowed conserva el comportamiento actual: crea el modelo', () => {
    vi.stubEnv('SENSITIVE_DATA_POLICY', '')
    for (const purpose of PURPOSES) expect(() => createLanguageModel('anthropic', purpose)).not.toThrow()
  })
})

describe('assertEgressAllowed', () => {
  it('un proveedor self-hosted pasa; uno general también; uno sensible y externo no', () => {
    const env = { SENSITIVE_DATA_POLICY: 'self-hosted-only' }
    expect(() => assertEgressAllowed({ surface: 'answer', provider: 'propio', dataClass: 'sensitive', residency: 'self-hosted', env })).not.toThrow()
    expect(() => assertEgressAllowed({ surface: 'x', provider: 'openai', dataClass: 'general', residency: 'external', env })).not.toThrow()
    expect(() => assertEgressAllowed({ surface: 'x', provider: 'openai', dataClass: 'sensitive', residency: 'external', env })).toThrow(
      SensitiveDataEgressError,
    )
  })
})
