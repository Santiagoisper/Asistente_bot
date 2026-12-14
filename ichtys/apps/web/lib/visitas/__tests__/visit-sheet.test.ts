import { describe, expect, it } from 'vitest'
import { buildVisitSheet, sourcePagesLabel } from '../visit-sheet'

const visit = (over: Record<string, unknown>) =>
  ({ name: 'V2', label: 'Semana 0', day: 0, windowDays: null, windowBefore: 2, windowAfter: 2, procedures: ['ECG'], sourcePages: [14, 12, 14], confidence: 'high', ...over }) as never

describe('hoja de visitas (fase 1)', () => {
  it('conserva el orden del cronograma y la lista completa de procedimientos', () => {
    const rows = buildVisitSheet({ visits: [visit({ name: 'V1', procedures: ['Consentimiento', 'Laboratorio'] }), visit({ name: 'V2' })] })
    expect(rows.map((r) => [r.order, r.name])).toEqual([[1, 'V1'], [2, 'V2']])
    expect(rows[0]!.procedures).toEqual(['Consentimiento', 'Laboratorio'])
  })

  it('ordena y deduplica las páginas de origen', () => {
    expect(buildVisitSheet({ visits: [visit({})] })[0]!.sourcePages).toEqual([12, 14])
  })

  it('muestra la ventana y usa «—» si el protocolo no la trae', () => {
    expect(buildVisitSheet({ visits: [visit({})] })[0]!.window).toBe('±2 d')
    expect(buildVisitSheet({ visits: [visit({ windowBefore: null, windowAfter: null })] })[0]!.window).toBe('—')
  })

  it('marca para revisar solo las visitas de confianza baja', () => {
    const rows = buildVisitSheet({ visits: [visit({ confidence: 'low' }), visit({ confidence: 'medium' })] })
    expect(rows.map((r) => r.needsReview)).toEqual([true, false])
  })

  it('rotula las páginas', () => {
    expect(sourcePagesLabel([])).toBe('')
    expect(sourcePagesLabel([12])).toBe('p. 12')
    expect(sourcePagesLabel([12, 14])).toBe('pp. 12, 14')
  })
})
