import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@ichtys/db', () => ({ EMBEDDING_DIMENSIONS: 1536, recordUsage: vi.fn() }))

const createMock = vi.fn()
const constructorMock = vi.fn()
vi.mock('openai', () => ({
  default: class FakeOpenAI {
    embeddings = { create: (...a: unknown[]) => createMock(...a) }
    constructor(o: unknown) {
      constructorMock(o)
    }
  },
}))

import { SensitiveDataEgressError } from '@ichtys/llm'
import { EmbeddingError, embedBatch } from '../embedder'
import {
  formatEmbeddingInput,
  getEmbeddingApiKey,
  getEmbeddingBaseUrl,
  getEmbeddingFingerprint,
  getEmbeddingModel,
  resolveEmbeddingProvider,
} from '../embedding-config'

const URL_PROPIA = 'https://vectores.centro.example/v1'
const MODELO = 'intfloat/multilingual-e5-large'

/** Todas las variables que influyen, en blanco: cada prueba arma solo lo que necesita. */
const VARS = [
  'EMBEDDING_PROVIDER',
  'EMBEDDING_MODEL',
  'EMBEDDING_BASE_URL',
  'OPENAI_API_KEY',
  'GOOGLE_GENERATIVE_AI_API_KEY',
  'GROQ_API_KEY',
  'SENSITIVE_DATA_POLICY',
  'SELF_HOSTED_EMBEDDING_BASE_URL',
  'SELF_HOSTED_EMBEDDING_MODEL',
  'SELF_HOSTED_EMBEDDING_API_KEY',
  'SELF_HOSTED_EMBEDDING_RESIDENCY',
  'SELF_HOSTED_EMBEDDING_DIMENSIONS',
  'SELF_HOSTED_EMBEDDING_PREFIX',
]

function env(vars: Record<string, string>) {
  for (const k of VARS) vi.stubEnv(k, '')
  for (const [k, v] of Object.entries(vars)) vi.stubEnv(k, v)
}

const PROPIO = {
  SELF_HOSTED_EMBEDDING_BASE_URL: URL_PROPIA,
  SELF_HOSTED_EMBEDDING_MODEL: MODELO,
  SELF_HOSTED_EMBEDDING_DIMENSIONS: '1024',
  SELF_HOSTED_EMBEDDING_PREFIX: 'e5',
}
const POLITICA = { SENSITIVE_DATA_POLICY: 'self-hosted-only' }
const DECLARADA = { SELF_HOSTED_EMBEDDING_RESIDENCY: 'self-hosted' }

function vector(n: number, v = 0.5): { embedding: number[]; index: number } {
  return { embedding: Array.from({ length: n }, () => v), index: 0 }
}

beforeEach(() => {
  createMock.mockReset()
  constructorMock.mockReset()
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('apagado por defecto: sin política nada cambia', () => {
  it('con la configuración propia cargada pero sin política, el proveedor y los prefijos son los de siempre', () => {
    env({ ...PROPIO, OPENAI_API_KEY: 'clave-sintetica' })
    expect(resolveEmbeddingProvider()).toBe('openai')
    expect(getEmbeddingModel()).toBe('text-embedding-3-small')
    expect(getEmbeddingBaseUrl()).toBeUndefined()
    expect(getEmbeddingApiKey()).toBe('clave-sintetica')
    expect(formatEmbeddingInput('hola', 'query')).toBe('hola')
    expect(getEmbeddingFingerprint()).toBe('openai:text-embedding-3-small:default')
  })

  it('groq sigue prefijando como antes', () => {
    env({ ...PROPIO, GROQ_API_KEY: 'g' })
    expect(resolveEmbeddingProvider()).toBe('groq')
    expect(formatEmbeddingInput('hola', 'query')).toBe('search_query: hola')
    expect(formatEmbeddingInput('hola', 'document')).toBe('search_document: hola')
  })

  it('no se activa solo: sin política ni EMBEDDING_PROVIDER no se elige el servidor propio', async () => {
    env({ ...PROPIO, ...DECLARADA })
    expect(resolveEmbeddingProvider()).toBe('openai')
  })
})

describe('con SENSITIVE_DATA_POLICY=self-hosted-only', () => {
  it('elige el servidor propio aunque haya claves externas, y no usa ninguna', async () => {
    env({ ...POLITICA, ...PROPIO, ...DECLARADA, OPENAI_API_KEY: 'clave-externa', GROQ_API_KEY: 'g' })
    expect(resolveEmbeddingProvider()).toBe('selfhosted')
    createMock.mockResolvedValue({ data: [vector(1024)] })
    await embedBatch(['texto de un protocolo'])
    expect(constructorMock).toHaveBeenCalledTimes(1)
    const opts = constructorMock.mock.calls[0]![0] as { apiKey: string; baseURL: string }
    expect(opts.baseURL).toBe(URL_PROPIA)
    expect(opts.apiKey).not.toBe('clave-externa')
    expect(opts.apiKey).not.toBe('g')
  })

  it('residencia sin declarar: rechaza por política con el proveedor propio y no crea cliente', async () => {
    env({ ...POLITICA, ...PROPIO })
    const err = await embedBatch(['texto']).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SensitiveDataEgressError)
    expect((err as SensitiveDataEgressError).provider).toBe('selfhosted')
    expect((err as SensitiveDataEgressError).surface).toBe('embeddings')
    expect(constructorMock).not.toHaveBeenCalled()
    expect(createMock).not.toHaveBeenCalled()
  })

  it('configuración incompleta (sin dimensiones): rechaza aunque la residencia esté declarada', async () => {
    env({ ...POLITICA, ...PROPIO, ...DECLARADA, SELF_HOSTED_EMBEDDING_DIMENSIONS: '' })
    await expect(embedBatch(['texto'])).rejects.toBeInstanceOf(SensitiveDataEgressError)
    expect(constructorMock).not.toHaveBeenCalled()
  })

  it('dirección con credenciales: rechaza y no crea cliente', async () => {
    env({ ...POLITICA, ...PROPIO, ...DECLARADA, SELF_HOSTED_EMBEDDING_BASE_URL: 'https://u:p@vectores.example/v1' })
    await expect(embedBatch(['texto'])).rejects.toBeInstanceOf(SensitiveDataEgressError)
    expect(constructorMock).not.toHaveBeenCalled()
  })

  it('la clave de OpenAI de la organización se ignora: la dirección sigue siendo la propia', async () => {
    env({ ...POLITICA, ...PROPIO, ...DECLARADA })
    createMock.mockResolvedValue({ data: [vector(1024)] })
    await embedBatch(['texto'], { openAiApiKey: 'sk-de-la-organizacion' })
    const opts = constructorMock.mock.calls[0]![0] as { apiKey: string; baseURL: string }
    expect(opts.baseURL).toBe(URL_PROPIA)
    expect(opts.apiKey).not.toBe('sk-de-la-organizacion')
  })

  it('EMBEDDING_BASE_URL no redirige el servidor propio', async () => {
    env({ ...POLITICA, ...PROPIO, ...DECLARADA, EMBEDDING_BASE_URL: 'https://otro.example/v1' })
    createMock.mockResolvedValue({ data: [vector(1024)] })
    await embedBatch(['texto'])
    expect((constructorMock.mock.calls[0]![0] as { baseURL: string }).baseURL).toBe(URL_PROPIA)
  })

  it('una elección explícita de proveedor externo no se cambia en silencio: se bloquea', async () => {
    env({ ...POLITICA, ...PROPIO, ...DECLARADA, EMBEDDING_PROVIDER: 'openai', OPENAI_API_KEY: 'k' })
    const err = await embedBatch(['texto']).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SensitiveDataEgressError)
    expect((err as SensitiveDataEgressError).provider).toBe('openai')
    expect(constructorMock).not.toHaveBeenCalled()
  })

  it('usa la clave del servidor propio si la hay, y un valor de relleno si no la pide', async () => {
    env({ ...POLITICA, ...PROPIO, ...DECLARADA, SELF_HOSTED_EMBEDDING_API_KEY: 'clave-del-servidor' })
    createMock.mockResolvedValue({ data: [vector(1024)] })
    await embedBatch(['texto'])
    expect((constructorMock.mock.calls[0]![0] as { apiKey: string }).apiKey).toBe('clave-del-servidor')

    constructorMock.mockReset()
    env({ ...POLITICA, ...PROPIO, ...DECLARADA })
    await embedBatch(['texto'])
    expect((constructorMock.mock.calls[0]![0] as { apiKey: string }).apiKey).toBeTruthy()
  })
})

describe('pedido al servidor propio', () => {
  it('manda el modelo declarado, float explícito, sin pedir dimensiones', async () => {
    env({ ...POLITICA, ...PROPIO, ...DECLARADA, EMBEDDING_MODEL: 'no-debe-usarse' })
    createMock.mockResolvedValue({ data: [vector(1024)] })
    await embedBatch(['texto'])
    const req = createMock.mock.calls[0]![0] as Record<string, unknown>
    expect(req.model).toBe(MODELO)
    expect(req.encoding_format).toBe('float')
    expect(req).not.toHaveProperty('dimensions')
  })

  it('prefijos E5: «passage: » para documentos y «query: » para preguntas', async () => {
    env({ ...POLITICA, ...PROPIO, ...DECLARADA })
    createMock.mockResolvedValue({ data: [vector(1024)] })
    await embedBatch(['uno'], { task: 'document' })
    await embedBatch(['dos'], { task: 'query' })
    expect((createMock.mock.calls[0]![0] as { input: string[] }).input).toEqual(['passage: uno'])
    expect((createMock.mock.calls[1]![0] as { input: string[] }).input).toEqual(['query: dos'])
  })

  it('sin declarar el prefijo, el texto va tal cual (no se adivina por el nombre del modelo)', async () => {
    env({ ...POLITICA, ...PROPIO, ...DECLARADA, SELF_HOSTED_EMBEDDING_PREFIX: '' })
    createMock.mockResolvedValue({ data: [vector(1024)] })
    await embedBatch(['uno'])
    expect((createMock.mock.calls[0]![0] as { input: string[] }).input).toEqual(['uno'])
  })
})

describe('dimensiones del servidor propio', () => {
  it('rellena con ceros el largo declarado hasta 1536 y conserva los valores', async () => {
    env({ ...POLITICA, ...PROPIO, ...DECLARADA })
    createMock.mockResolvedValue({ data: [vector(1024, 0.25)] })
    const [r] = await embedBatch(['texto'])
    expect(r!.embedding).toHaveLength(1536)
    expect(r!.embedding.slice(0, 1024).every((x) => x === 0.25)).toBe(true)
    expect(r!.embedding.slice(1024).every((x) => x === 0)).toBe(true)
  })

  it.each([768, 1000, 1025, 1535])('rechaza un vector de %i (no es el largo declarado)', async (n) => {
    env({ ...POLITICA, ...PROPIO, ...DECLARADA })
    createMock.mockResolvedValue({ data: [vector(n)] })
    const err = await embedBatch(['texto']).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(EmbeddingError)
    expect((err as EmbeddingError).code).toBe('embedding_dimension_mismatch')
  })

  it('acepta un vector que ya mide 1536', async () => {
    env({ ...POLITICA, ...PROPIO, ...DECLARADA })
    createMock.mockResolvedValue({ data: [vector(1536)] })
    const [r] = await embedBatch(['texto'])
    expect(r!.embedding).toHaveLength(1536)
  })

  it('los demás proveedores siguen aceptando 768 y rechazando 1024', async () => {
    env({ GROQ_API_KEY: 'g', EMBEDDING_PROVIDER: 'groq' })
    createMock.mockResolvedValue({ data: [vector(1024)] })
    const err = await embedBatch(['texto']).catch((e: unknown) => e)
    expect((err as EmbeddingError).code).toBe('embedding_dimension_mismatch')
  })
})

describe('proveedor propio elegido sin política', () => {
  it('sin configuración completa falla con config_missing y no crea cliente', async () => {
    env({ EMBEDDING_PROVIDER: 'selfhosted' })
    const err = await embedBatch(['texto']).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(EmbeddingError)
    expect((err as EmbeddingError).code).toBe('embedding_config_missing')
    expect(constructorMock).not.toHaveBeenCalled()
  })

  it('la huella del espacio vectorial incluye proveedor, modelo y dirección propios', () => {
    env({ ...POLITICA, ...PROPIO, ...DECLARADA })
    expect(getEmbeddingFingerprint()).toBe(`selfhosted:${MODELO}:${URL_PROPIA}`)
    env({ OPENAI_API_KEY: 'k' })
    expect(getEmbeddingFingerprint()).not.toContain('selfhosted')
  })
})
