import { describe, expect, it } from 'vitest'
import { conditionFor, conditionsToText, parseConditions } from '../procedure-conditions'

const procs = ['Test de embarazo', 'ECG', 'Laboratorio']

describe('parseConditions', () => {
  it('lee una condición por línea y devuelve el nombre exacto del procedimiento', () => {
    const r = parseConditions('test de embarazo = solo mujeres en edad fértil\n\nECG = rama B', procs)
    expect(r).toEqual({ ok: true, conditions: [{ procedure: 'Test de embarazo', condition: 'solo mujeres en edad fértil' }, { procedure: 'ECG', condition: 'rama B' }] })
  })
  it('vacío es válido y no deja condiciones', () => {
    expect(parseConditions('  \n', procs)).toEqual({ ok: true, conditions: [] })
  })
  it('rechaza un procedimiento que no está en la visita, nombrándolo', () => {
    const r = parseConditions('Biopsia = rama A', procs)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('Biopsia')
  })
  it('rechaza líneas sin "=" o con condición vacía', () => {
    expect(parseConditions('ECG rama B', procs).ok).toBe(false)
    expect(parseConditions('ECG =  ', procs).ok).toBe(false)
  })
  it('rechaza condiciones de más de 300 caracteres', () => {
    expect(parseConditions(`ECG = ${'x'.repeat(301)}`, procs).ok).toBe(false)
  })
})

describe('conditionsToText / conditionFor', () => {
  const visit = { procedures: procs, procedureConditions: [{ procedure: 'ECG', condition: 'rama B' }] }
  it('ida y vuelta del texto', () => {
    const text = conditionsToText(visit.procedureConditions)
    expect(text).toBe('ECG = rama B')
    expect(parseConditions(text, procs)).toEqual({ ok: true, conditions: visit.procedureConditions })
  })
  it('alinea la condición con cada procedimiento y tolera specs viejos sin el campo', () => {
    expect(conditionFor(visit)).toEqual([null, 'rama B', null])
    expect(conditionFor({ procedures: procs })).toEqual([null, null, null])
  })
})
