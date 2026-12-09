import { bloqueos, problemasDeAprobacion, verificarCadena } from '@ichtys/clinical'
import { describe, expect, it } from 'vitest'
import { armarConsultaSimulada } from '../simulada'

/** La consulta inventada pasa por la lógica real: acá se prueba que salga bien armada y limpia de huella de voz. */
const AHORA = new Date('2026-12-09T12:00:00.000Z')

describe('consulta simulada', () => {
  it('distingue al médico del paciente con la lógica real y no deja avisos', async () => {
    const r = await armarConsultaSimulada(AHORA, 'user_medica')
    expect(r.tramos.map((t) => t.rol)).toEqual(['medico', 'paciente', 'medico', 'paciente', 'medico', 'paciente', 'medico'])
    expect(r.avisos).toEqual([])
  })

  it('arma una primera revisión válida, sin predecesora, a nombre de quien la crea y con la fecha dada', async () => {
    const { revision } = await armarConsultaSimulada(AHORA, 'user_medica')
    expect(revision.numero).toBe(1)
    expect(revision.hashPrevio).toBeNull()
    expect(revision.autor).toBe('user_medica')
    expect(revision.fecha).toBe(AHORA.toISOString())
    expect(verificarCadena([revision])).toBe(true)
  })

  it('cada frase cita tramos que existen y la nota queda lista para revisar, sin bloqueos', async () => {
    const r = await armarConsultaSimulada(AHORA, 'user_medica')
    expect(problemasDeAprobacion(r.revision, r.tramos)).toEqual([])
    expect(bloqueos({ problemas: [], avisos: r.avisos, confirmados: [] })).toEqual([])
  })

  it('el primer tramo dice que es simulada, para que nadie la confunda con una consulta real', async () => {
    const r = await armarConsultaSimulada(AHORA, 'user_medica')
    expect(r.tramos[0]!.texto).toContain('Consulta simulada')
  })
})
