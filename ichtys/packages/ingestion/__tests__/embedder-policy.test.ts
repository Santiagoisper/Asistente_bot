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
import { embedBatch } from '../embedder'

/**
 * Los vectores de búsqueda llevan el texto de los documentos y las preguntas: con la política
 * self-hosted-only no se crea ningún cliente ni se manda nada, ni por la clave de la instalación
 * ni por la clave de la organización.
 */
const fetchSpy = vi.fn()
beforeEach(() => {
  createMock.mockReset()
  constructorMock.mockReset()
  fetchSpy.mockReset()
  vi.stubGlobal('fetch', fetchSpy)
  vi.stubEnv('OPENAI_API_KEY', 'clave-sintetica')
  vi.stubEnv('SENSITIVE_DATA_POLICY', 'self-hosted-only')
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

async function causa(p: Promise<unknown>): Promise<SensitiveDataEgressError> {
  try {
    await p
  } catch (err) {
    expect(err).toBeInstanceOf(SensitiveDataEgressError)
    return err as SensitiveDataEgressError
  }
  throw new Error('se esperaba SensitiveDataEgressError')
}

describe('embedBatch con SENSITIVE_DATA_POLICY=self-hosted-only', () => {
  it('clave de la instalación: rechaza por política y no crea cliente', async () => {
    const err = await causa(embedBatch(['texto de un protocolo']))
    expect(err.surface).toBe('embeddings')
    expect(err.dataClass).toBe('sensitive')
    expect(constructorMock).not.toHaveBeenCalled()
    expect(createMock).not.toHaveBeenCalled()
  })

  it('clave de la organización: tampoco sale (bajo la política se ignora y manda el destino propio, sin declarar)', async () => {
    const err = await causa(embedBatch(['texto'], { openAiApiKey: 'sk-de-la-organizacion' }))
    expect(err.provider).toBe('selfhosted')
    expect(constructorMock).not.toHaveBeenCalled()
    expect(createMock).not.toHaveBeenCalled()
  })

  it('con la política por defecto el cliente se crea como siempre', async () => {
    vi.stubEnv('SENSITIVE_DATA_POLICY', '')
    createMock.mockResolvedValue({ data: [{ embedding: Array.from({ length: 1536 }, () => 0.1), index: 0 }] })
    await embedBatch(['texto'])
    expect(constructorMock).toHaveBeenCalledTimes(1)
  })
})
