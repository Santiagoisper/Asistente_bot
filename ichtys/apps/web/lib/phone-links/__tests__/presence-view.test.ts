import { describe, expect, it } from 'vitest'
import { buildPresenceView } from '../presence-view'
import type { DecryptedLocationEvidence } from '../location-evidence'

/**
 * La vista de presencialidad para la ficha (D26): traduce la evaluación pura a
 * lo que la pantalla necesita. «far» se llama «review» («a revisar») en la
 * superficie — la palabra «no presencial» no existe. Y de las coordenadas no
 * queda rastro: solo veredicto, distancia aproximada, motivo y horas.
 */

const toma = (
  moment: 'consent' | 'recording',
  overrides: Partial<DecryptedLocationEvidence> = {},
): DecryptedLocationEvidence => ({
  moment,
  takenAt: new Date('2026-12-16T15:00:00.000Z'),
  linkId: 'link-1',
  point: { latitude: -34.6, longitude: -58.38, accuracyM: 10, missingReason: null },
  ...overrides,
})

const sinPosicion = (reason: 'denied' | 'no_signal' | 'unsupported' | null): DecryptedLocationEvidence['point'] => ({
  latitude: null,
  longitude: null,
  accuracyM: null,
  missingReason: reason,
})

describe('buildPresenceView (D26)', () => {
  it('dos posiciones cercanas → verified con distancia y umbral redondeados', () => {
    const view = buildPresenceView([toma('consent'), toma('recording', { point: { latitude: -34.6002, longitude: -58.3802, accuracyM: 12, missingReason: null } })])
    expect(view.verdict).toBe('verified')
    expect(view.missing).toBeNull()
    // Δ de 0.0002° en cada eje ≈ 29 m en Buenos Aires; con precisiones 10+12 el umbral efectivo es 122.
    expect(view.distanceM).toBeGreaterThan(20)
    expect(view.distanceM).toBeLessThan(40)
    expect(view.thresholdM).toBe(122)
    expect(view.moments.consent).toEqual({ registered: true, takenAt: '2026-12-16T15:00:00.000Z', result: 'position' })
    expect(view.moments.recording.result).toBe('position')
  })

  it('dos posiciones LEJOS → «review» (a revisar), jamás «far» ni «no presencial»', () => {
    const view = buildPresenceView([toma('consent'), toma('recording', { point: { latitude: -33.45, longitude: -70.66, accuracyM: null, missingReason: null } })])
    expect(view.verdict).toBe('review')
    expect(view.verdict).not.toBe('far')
    expect(JSON.stringify(view)).not.toContain('no_presencial')
    expect(view.distanceM).toBeGreaterThan(100_000)
  })

  it('la constancia existe pero sin posición (denied) → no_data missing consent con el motivo', () => {
    const view = buildPresenceView([toma('consent', { point: sinPosicion('denied') }), toma('recording')])
    expect(view).toMatchObject({
      verdict: 'no_data',
      distanceM: null,
      thresholdM: null,
      missing: 'consent',
      moments: { consent: { registered: true, result: 'denied' }, recording: { result: 'position' } },
    })
  })

  it('la toma de un momento SIN posición cuenta como faltante aunque exista la fila', () => {
    const view = buildPresenceView([toma('recording', { point: sinPosicion('no_signal') })])
    expect(view).toMatchObject({ verdict: 'no_data', missing: 'both', moments: { recording: { result: 'no_signal' } } })
  })

  it('falta la grabación → no_data missing recording; vacío total → both sin tomas', () => {
    expect(buildPresenceView([toma('consent')]).missing).toBe('recording')
    expect(buildPresenceView([])).toMatchObject({ verdict: 'no_data', missing: 'both', moments: { consent: { result: 'not_registered' }, recording: { result: 'not_registered' } } })
  })

  it('fila ilegible (posición null sin motivo) → «unreadable», sin inventar motivo', () => {
    const view = buildPresenceView([toma('consent', { point: sinPosicion(null) }), toma('recording')])
    expect(view.moments.consent.result).toBe('unreadable')
    expect(view.missing).toBe('consent')
  })

  it('usa la toma MÁS RECIENTE de cada momento (la lista viene ordenada desc)', () => {
    const vieja = toma('consent', { takenAt: new Date('2026-12-10T10:00:00.000Z'), point: sinPosicion('no_signal') })
    const nueva = toma('consent', { takenAt: new Date('2026-12-16T15:00:00.000Z') })
    const view = buildPresenceView([nueva, vieja, toma('recording')])
    expect(view.verdict).toBe('verified')
    expect(view.moments.consent.takenAt).toBe('2026-12-16T15:00:00.000Z')
  })

  it('umbral custom se respeta y viaja en el umbral efectivo', () => {
    const lejos = buildPresenceView([toma('consent'), toma('recording', { point: { latitude: -34.61, longitude: -58.39, accuracyM: 0, missingReason: null } })])
    expect(lejos.verdict).toBe('review')
    const mismoPar = buildPresenceView([toma('consent'), toma('recording', { point: { latitude: -34.61, longitude: -58.39, accuracyM: 0, missingReason: null } })], { thresholdM: 5000 })
    expect(mismoPar.verdict).toBe('verified')
    expect(mismoPar.thresholdM).toBe(5010)
  })

  it('de las coordenadas NO queda rastro en la vista (regresión de fuga)', () => {
    const view = buildPresenceView([toma('consent', { point: { latitude: -34.123456, longitude: -58.654321, accuracyM: 7, missingReason: null } }), toma('recording')])
    const serializado = JSON.stringify(view)
    expect(serializado).not.toContain('-34.123456')
    expect(serializado).not.toContain('-58.654321')
    expect(serializado).not.toContain('latitude')
    expect(serializado).not.toContain('longitude')
    expect(serializado).not.toContain('accuracy')
  })
})

/**
 * Mutaciones L-003 (sed inverso, NUNCA git checkout --):
 * 1. `evaluation.status === 'far' ? 'review' : 'verified'` → pasar 'far' directo:
 *    el test de review y el de «no presencial» deben fallar.
 * 2. Agregar latitude al PresenceView/momentView: el test de fuga debe fallar.
 * 3. `evidence.find(...)` → `evidence.at(-1)` (toma más vieja): el test de más
 *    reciente debe fallar.
 */
