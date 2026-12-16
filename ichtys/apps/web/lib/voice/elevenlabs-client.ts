import { ElevenLabsClient } from '@elevenlabs/elevenlabs-js'

/**
 * elevenlabs-client.ts — cliente del SDK de ElevenLabs, SOLO para código de servidor.
 *
 * Reglas:
 *  - La clave sale de ELEVENLABS_API_KEY (entorno del servidor). Nunca va en el código,
 *    en un componente 'use client' ni en una variable NEXT_PUBLIC_*.
 *  - Sin clave falla con un mensaje claro que NO incluye ningún valor.
 *  - Hoy nada lo usa: es la base lista para cuando haya un caso de uso. Antes de enviar
 *    datos clínicos a un proveedor externo hay que pasar por la arquitectura de egreso
 *    (packages/llm/__tests__/egress-architecture.test.ts) y por Calidad.
 */
export function getElevenLabsClient(): ElevenLabsClient {
  const apiKey = process.env.ELEVENLABS_API_KEY
  if (!apiKey) {
    throw new Error('ELEVENLABS_API_KEY no está configurada en el servidor')
  }
  return new ElevenLabsClient({ apiKey })
}
