import { describe, expect, it } from 'vitest'
import nextConfig from '../../next.config'

/**
 * Permissions-Policy por ruta (D26): la evidencia de presencialidad pide
 * geolocation SOLO en la pantalla del teléfono (/m/[token]); el resto del
 * sitio responde geolocation=() aunque un script inyectado lo intente.
 */

interface HeaderEntry {
  key: string
  value: string
}
interface RouteEntry {
  source: string
  headers: HeaderEntry[]
}

function permissionPolicy(headers: HeaderEntry[]): string | undefined {
  return headers.find((header) => header.key === 'Permissions-Policy')?.value
}

describe('Permissions-Policy por ruta (D26)', () => {
  it('la regla global cierra geolocation para TODO el sitio', async () => {
    const rules = (await nextConfig.headers?.()) as RouteEntry[]
    const global = rules.find((rule) => rule.source === '/(.*)')
    expect(global).toBeDefined()
    expect(permissionPolicy(global!.headers)).toBe('camera=(), microphone=(self), geolocation=(), payment=()')
  })

  it('/m/:path* habilita geolocation solo para self', async () => {
    const rules = (await nextConfig.headers?.()) as RouteEntry[]
    const phone = rules.find((rule) => rule.source === '/m/:path*')
    expect(phone).toBeDefined()
    expect(permissionPolicy(phone!.headers)).toBe('camera=(), microphone=(self), geolocation=(self), payment=()')
  })

  it('la regla de /m va DESPUÉS de la global: la última que matchea gana', async () => {
    const rules = (await nextConfig.headers?.()) as RouteEntry[]
    const globalIndex = rules.findIndex((rule) => rule.source === '/(.*)')
    const phoneIndex = rules.findIndex((rule) => rule.source === '/m/:path*')
    expect(globalIndex).toBeGreaterThanOrEqual(0)
    expect(phoneIndex).toBeGreaterThan(globalIndex)
  })

  it('la regla de /m SOLO redefine Permissions-Policy: las demás cabeceras siguen viniendo de la global', async () => {
    const rules = (await nextConfig.headers?.()) as RouteEntry[]
    const phone = rules.find((rule) => rule.source === '/m/:path*')
    expect(phone!.headers.map((header) => header.key)).toEqual(['Permissions-Policy'])
  })
})

/**
 * Mutaciones L-003 (revertir con sed inverso, NUNCA git checkout --):
 * 1. `geolocation=(self)` → `geolocation=()` en la regla de /m: el test de /m debe fallar.
 * 2. Mover la regla de /m ANTES de la global: el test de orden debe fallar.
 * 3. Borrar `geolocation=()` de la global: el test de la global debe fallar.
 */
