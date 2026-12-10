import { describe, expect, it } from 'vitest'
import { formatSampleDate, labProvenanceText } from '../lab-provenance'

const LAB_REPORT = { kind: 'lab_report', reportId: '11111111-1111-4111-8111-111111111111' } as const
const EVOLUTION = { kind: 'evolution', evolutionId: '22222222-2222-4222-8222-222222222222' } as const
const PASTED = { kind: 'pasted_text' } as const

/**
 * Qué dice la ficha del origen y de la fecha de cada valor de laboratorio (nota C4, D1, D2, D5).
 * Cada prueba asierta el texto exacto: lo que no se guardó no se completa.
 */
describe('formatSampleDate', () => {
  it('pone el día primero y no se corre por el huso horario', () => {
    // 2 de enero: si se confundiera día con mes saldría 01/02/2026.
    expect(formatSampleDate('2026-01-02')).toBe('02/01/2026')
    expect(formatSampleDate('2026-12-31')).toBe('31/12/2026')
  })

  it('un texto que no es una fecha no se muestra como fecha', () => {
    expect(formatSampleDate('24/09/2026')).toBeNull()
    expect(formatSampleDate('2026-09-24T00:00:00Z')).toBeNull()
    expect(formatSampleDate('')).toBeNull()
  })
})

describe('labProvenanceText', () => {
  it('un valor de un informe con fecha confirmada dice la fecha y el informe', () => {
    expect(labProvenanceText({ source: LAB_REPORT, sampleDate: '2026-09-24' })).toBe(
      'Muestra del 24/09/2026 · informe de laboratorio',
    )
  })

  it('una fecha declarada desconocida (null) dice «desconocida», no inventa una', () => {
    expect(labProvenanceText({ source: LAB_REPORT, sampleDate: null })).toBe(
      'Fecha de muestra desconocida · informe de laboratorio',
    )
  })

  it('un perfil anterior, sin origen ni fecha, lo dice con todas las letras (D5)', () => {
    expect(labProvenanceText({})).toBe('Fecha de muestra desconocida · sin origen registrado')
  })

  it('cada origen tiene su rótulo', () => {
    expect(labProvenanceText({ source: EVOLUTION })).toBe('Fecha de muestra desconocida · evolución')
    expect(labProvenanceText({ source: PASTED })).toBe('Fecha de muestra desconocida · texto pegado')
  })

  it('una fecha mal formada no se muestra: queda «desconocida»', () => {
    expect(labProvenanceText({ source: LAB_REPORT, sampleDate: 'ayer' })).toBe(
      'Fecha de muestra desconocida · informe de laboratorio',
    )
  })
})
