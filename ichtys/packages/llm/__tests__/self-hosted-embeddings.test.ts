import { describe, expect, it } from 'vitest'
import {
  assertEmbeddingEgressAllowed,
  resolveEmbeddingResidency,
  SensitiveDataEgressError,
} from '../data-policy'
import { getSelfHostedEmbeddingConfig, getSelfHostedEmbeddingResidency } from '../self-hosted-embeddings'

const BASE = {
  SELF_HOSTED_EMBEDDING_BASE_URL: 'https://vectores.centro.example/v1',
  SELF_HOSTED_EMBEDDING_MODEL: 'intfloat/multilingual-e5-large',
  SELF_HOSTED_EMBEDDING_DIMENSIONS: '1024',
}
const POLICY = { SENSITIVE_DATA_POLICY: 'self-hosted-only' }

describe('configuración de vectores propios', () => {
  it('completa y válida', () => {
    expect(getSelfHostedEmbeddingConfig(BASE)).toEqual({
      baseUrl: 'https://vectores.centro.example/v1',
      model: 'intfloat/multilingual-e5-large',
      apiKey: undefined,
      residency: 'external',
      dimensions: 1024,
      prefix: 'none',
    })
  })

  it.each([
    ['sin dirección', { ...BASE, SELF_HOSTED_EMBEDDING_BASE_URL: '' }],
    ['sin modelo', { ...BASE, SELF_HOSTED_EMBEDDING_MODEL: '' }],
    ['sin dimensiones', { ...BASE, SELF_HOSTED_EMBEDDING_DIMENSIONS: '' }],
    ['dirección que no es http(s)', { ...BASE, SELF_HOSTED_EMBEDDING_BASE_URL: 'ftp://x/v1' }],
    ['dirección con credenciales', { ...BASE, SELF_HOSTED_EMBEDDING_BASE_URL: 'https://u:p@x.example/v1' }],
    ['dirección ilegible', { ...BASE, SELF_HOSTED_EMBEDDING_BASE_URL: 'no es una url' }],
    ['dimensiones cero', { ...BASE, SELF_HOSTED_EMBEDDING_DIMENSIONS: '0' }],
    ['dimensiones mayores que la columna', { ...BASE, SELF_HOSTED_EMBEDDING_DIMENSIONS: '1537' }],
    ['dimensiones decimales', { ...BASE, SELF_HOSTED_EMBEDDING_DIMENSIONS: '10.5' }],
    ['dimensiones en notación científica', { ...BASE, SELF_HOSTED_EMBEDDING_DIMENSIONS: '1e3' }],
    ['dimensiones negativas', { ...BASE, SELF_HOSTED_EMBEDDING_DIMENSIONS: '-5' }],
  ])('falla cerrado: %s', (_c, env) => {
    expect(getSelfHostedEmbeddingConfig(env)).toBeNull()
  })

  it('los prefijos E5 solo se activan por declaración, no por el nombre del modelo', () => {
    expect(getSelfHostedEmbeddingConfig(BASE)?.prefix).toBe('none')
    expect(getSelfHostedEmbeddingConfig({ ...BASE, SELF_HOSTED_EMBEDDING_PREFIX: 'E5' })?.prefix).toBe('e5')
    expect(getSelfHostedEmbeddingConfig({ ...BASE, SELF_HOSTED_EMBEDDING_PREFIX: 'otro' })?.prefix).toBe('none')
  })
})

describe('residencia de los vectores propios', () => {
  it('sin declarar es externa; solo «self-hosted» la cambia', () => {
    expect(getSelfHostedEmbeddingResidency(BASE)).toBe('external')
    expect(getSelfHostedEmbeddingResidency({ ...BASE, SELF_HOSTED_EMBEDDING_RESIDENCY: 'self-hosted' })).toBe('self-hosted')
    expect(getSelfHostedEmbeddingResidency({ ...BASE, SELF_HOSTED_EMBEDDING_RESIDENCY: 'Self-Hosted' })).toBe('self-hosted')
    expect(getSelfHostedEmbeddingResidency({ ...BASE, SELF_HOSTED_EMBEDDING_RESIDENCY: 'true' })).toBe('external')
  })

  it('declarar la residencia sin configuración completa no sirve: sigue externa', () => {
    expect(getSelfHostedEmbeddingResidency({ SELF_HOSTED_EMBEDDING_RESIDENCY: 'self-hosted' })).toBe('external')
  })

  it('la residencia declarada para el modelo de lenguaje NO vale para los vectores', () => {
    expect(getSelfHostedEmbeddingResidency({ ...BASE, SELF_HOSTED_LLM_RESIDENCY: 'self-hosted' })).toBe('external')
  })

  it('solo el proveedor «selfhosted» puede salir de externo, aunque otro nombre traiga la declaración', () => {
    const env = { ...BASE, SELF_HOSTED_EMBEDDING_RESIDENCY: 'self-hosted' }
    expect(resolveEmbeddingResidency('selfhosted', env)).toBe('self-hosted')
    for (const p of ['openai', 'google', 'groq', 'cualquier-otro']) {
      expect(resolveEmbeddingResidency(p, env)).toBe('external')
    }
  })
})

describe('guardia de salida de los vectores', () => {
  const declared = { ...BASE, SELF_HOSTED_EMBEDDING_RESIDENCY: 'self-hosted' }

  it('con self-hosted-only y residencia sin declarar: bloquea y nombra al proveedor propio', () => {
    try {
      assertEmbeddingEgressAllowed('selfhosted', { ...POLICY, ...BASE })
    } catch (err) {
      expect(err).toBeInstanceOf(SensitiveDataEgressError)
      const e = err as SensitiveDataEgressError
      expect(e.surface).toBe('embeddings')
      expect(e.provider).toBe('selfhosted')
      expect(e.dataClass).toBe('sensitive')
      return
    }
    throw new Error('se esperaba SensitiveDataEgressError')
  })

  it('con self-hosted-only y configuración incompleta: bloquea aunque se declare la residencia', () => {
    expect(() =>
      assertEmbeddingEgressAllowed('selfhosted', {
        ...POLICY,
        ...declared,
        SELF_HOSTED_EMBEDDING_DIMENSIONS: '',
      }),
    ).toThrow(SensitiveDataEgressError)
  })

  it('con self-hosted-only y residencia declarada: deja pasar', () => {
    expect(() => assertEmbeddingEgressAllowed('selfhosted', { ...POLICY, ...declared })).not.toThrow()
  })

  it('con self-hosted-only un proveedor externo sigue bloqueado aunque exista la declaración', () => {
    for (const p of ['openai', 'google', 'groq']) {
      expect(() => assertEmbeddingEgressAllowed(p, { ...POLICY, ...declared })).toThrow(SensitiveDataEgressError)
    }
  })

  it('sin política no cambia nada: todo pasa', () => {
    for (const p of ['openai', 'google', 'groq', 'selfhosted']) {
      expect(() => assertEmbeddingEgressAllowed(p, {})).not.toThrow()
    }
  })
})
