import { afterEach, describe, expect, it, vi } from 'vitest'
import { getElevenLabsClient } from '../elevenlabs-client'

describe('getElevenLabsClient', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('falla con mensaje claro si falta la clave, sin exponer ningún valor', () => {
    vi.stubEnv('ELEVENLABS_API_KEY', '')
    expect(() => getElevenLabsClient()).toThrowError('ELEVENLABS_API_KEY no está configurada en el servidor')
  })

  it('crea el cliente cuando la clave existe (sin llamar a la red)', () => {
    vi.stubEnv('ELEVENLABS_API_KEY', 'clave-de-prueba')
    expect(getElevenLabsClient()).toBeDefined()
  })
})
