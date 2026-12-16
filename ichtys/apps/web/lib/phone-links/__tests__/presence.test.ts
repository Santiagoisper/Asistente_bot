import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PRESENCE_THRESHOLD_M,
  evaluatePresence,
  haversineDistanceM,
  type LocationEvidencePoint,
} from '../presence'

const position = (
  latitude: number,
  longitude: number,
  accuracyM: number | null = null,
): LocationEvidencePoint => ({ latitude, longitude, accuracyM, missingReason: null })

const missing = (reason: LocationEvidencePoint['missingReason']): LocationEvidencePoint => ({
  latitude: null,
  longitude: null,
  accuracyM: null,
  missingReason: reason,
})

describe('haversineDistanceM (D26)', () => {
  it('mismo punto → 0 m exactos', () => {
    expect(haversineDistanceM({ latitude: -34.6037, longitude: -58.3816 }, { latitude: -34.6037, longitude: -58.3816 })).toBe(0)
  })

  it('0.001° de longitud en el ecuador ≈ 111.19 m (cota conocida, no circular)', () => {
    const d = haversineDistanceM({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 0.001 })
    expect(d).toBeGreaterThan(111.1)
    expect(d).toBeLessThan(111.3)
  })

  it('antípodas ≈ medio meridiano (π·R ≈ 20015 km), sin NaN', () => {
    const d = haversineDistanceM({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 180 })
    expect(Number.isFinite(d)).toBe(true)
    expect(d).toBeGreaterThan(20_014_000)
    expect(d).toBeLessThan(20_016_000)
  })

  it('es simétrica', () => {
    const a = { latitude: 10.5, longitude: -70.2 }
    const b = { latitude: 10.52, longitude: -70.18 }
    expect(haversineDistanceM(a, b)).toBeCloseTo(haversineDistanceM(b, a), 9)
  })
})

describe('evaluatePresence (D26) — decisiones de Santiago', () => {
  it('mismo punto → verified con distancia 0', () => {
    const r = evaluatePresence(position(-34.6, -58.38), position(-34.6, -58.38))
    expect(r).toEqual({ status: 'verified', distanceM: 0, effectiveThresholdM: DEFAULT_PRESENCE_THRESHOLD_M })
  })

  it('111 m sin precisión reportada → far (umbral default 100)', () => {
    const r = evaluatePresence(position(0, 0), position(0, 0.001))
    expect(r.status).toBe('far')
    if (r.status !== 'no_data') expect(r.effectiveThresholdM).toBe(100)
  })

  it('la MISMA distancia con ±30 m de precisión en cada lectura → verified (el umbral suma lo reportado)', () => {
    const r = evaluatePresence(position(0, 0, 30), position(0, 0.001, 30))
    expect(r.status).toBe('verified')
    if (r.status === 'verified') expect(r.effectiveThresholdM).toBe(160)
  })

  it('borde exacto: distancia == umbral efectivo → verified («<=», no «<»)', () => {
    const aPoint = { latitude: -33.45, longitude: -70.66 }
    const bPoint = { latitude: -33.452, longitude: -70.659 }
    const a = position(aPoint.latitude, aPoint.longitude)
    const b = position(bPoint.latitude, bPoint.longitude)
    const d = haversineDistanceM(aPoint, bPoint)
    // Umbral calibrado para caer EXACTO en la distancia medida.
    expect(evaluatePresence(a, b, { thresholdM: d }).status).toBe('verified')
    // Un metro menos y ya está lejos.
    expect(evaluatePresence(a, b, { thresholdM: d - 1 }).status).toBe('far')
  })

  it('umbral custom: 5 km vuelve «cerca» a los 111 m', () => {
    expect(evaluatePresence(position(0, 0), position(0, 0.001), { thresholdM: 5000 }).status).toBe('verified')
  })

  it('antípodas → far aunque las precisiones sean enormes', () => {
    const r = evaluatePresence(position(0, 0, 50_000), position(0, 180, 50_000))
    expect(r.status).toBe('far')
  })

  it('falta SOLO el consentimiento → no_data missing consent (jamás «no presencial»)', () => {
    const r = evaluatePresence(missing('denied'), position(-34.6, -58.38))
    expect(r).toEqual({ status: 'no_data', missing: 'consent' })
  })

  it('falta SOLO la grabación → no_data missing recording', () => {
    const r = evaluatePresence(position(-34.6, -58.38), missing('no_signal'))
    expect(r).toEqual({ status: 'no_data', missing: 'recording' })
  })

  it('faltan ambas → no_data missing both', () => {
    expect(evaluatePresence(missing('denied'), missing('unsupported'))).toEqual({ status: 'no_data', missing: 'both' })
    expect(evaluatePresence(null, null)).toEqual({ status: 'no_data', missing: 'both' })
    expect(evaluatePresence(undefined, undefined)).toEqual({ status: 'no_data', missing: 'both' })
  })

  it('evidencia anterior a la funcionalidad (una null, otra con posición) → no_data, no far', () => {
    expect(evaluatePresence(null, position(1, 1))).toEqual({ status: 'no_data', missing: 'consent' })
    expect(evaluatePresence(position(1, 1), null)).toEqual({ status: 'no_data', missing: 'recording' })
  })

  it('fila inconsistente (sin lat/lng y sin motivo) → no_data, no se inventa posición', () => {
    const r = evaluatePresence({ latitude: null, longitude: null, accuracyM: null, missingReason: null }, position(1, 1))
    expect(r).toEqual({ status: 'no_data', missing: 'consent' })
  })

  it('precisión null aporta 0 al umbral efectivo (100+0+25 = 125 exactos)', () => {
    const r = evaluatePresence(position(0, 0, null), position(0, 0.001, 25))
    if (r.status !== 'verified') throw new Error('111.19 m ≤ 125 m debió dar verified')
    expect(r.effectiveThresholdM).toBe(125)
  })

  it('si se IGNORARA la precisión reportada, 111 m con umbral 100 daría far (control de sensibilidad)', () => {
    const r = evaluatePresence(position(0, 0), position(0, 0.001), { thresholdM: 100 })
    expect(r.status).toBe('far')
  })
})

/**
 * Mutaciones L-003 (revertir con sed inverso, NUNCA git checkout --):
 * 1. `<= effectiveThresholdM` → `< effectiveThresholdM`: el test del borde exacto debe fallar.
 * 2. Sacar `+ (consent.accuracyM ?? 0) + (recording.accuracyM ?? 0)`: el test de ±30 m debe fallar.
 * 3. Devolver 'far' cuando falta un lado: los tests de no_data deben fallar.
 */
