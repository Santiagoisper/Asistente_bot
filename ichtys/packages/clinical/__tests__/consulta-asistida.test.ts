import { describe, expect, it } from 'vitest'
import {
  aprobar,
  crearHuella,
  etiquetarTramos,
  nuevaRevision,
  problemasDeAprobacion,
  verificarCadena,
  type Tramo,
} from '../consulta'

// Voces simuladas: vectores de 4 dimensiones, sin audio ni datos reales.
const MEDICO = [1, 0.1, 0, 0]
const PACIENTE = [0, 0.2, 1, 0.3]
const PARECIDA = [0.5, 0.8, 0.3, 0] // ni claramente médico ni paciente

const tramo = (id: string, emb: number[], ms = 6000, texto = id): Tramo => ({
  id,
  inicioMs: 0,
  finMs: ms,
  texto,
  embedding: emb,
})

describe('huella de voz', () => {
  const huella = crearHuella([tramo('e1', MEDICO), tramo('e2', [0.95, 0.15, 0.02, 0])])

  it('etiqueta médico y paciente por similitud', () => {
    const r = etiquetarTramos([tramo('a', MEDICO), tramo('b', PACIENTE)], huella)
    expect(r.map((t) => t.rol)).toEqual(['medico', 'paciente'])
  })

  it('un tramo dudoso queda incierto, no se adivina', () => {
    const [t] = etiquetarTramos([tramo('c', PARECIDA)], huella)
    expect(t!.rol).toBe('incierto')
  })

  it('una huella con poca voz es débil y nunca afirma médico', () => {
    const corta = crearHuella([tramo('e', MEDICO, 3000)])
    expect(corta.debil).toBe(true)
    const [t] = etiquetarTramos([tramo('a', MEDICO)], corta)
    expect(t!.rol).toBe('incierto')
  })

  it('un tramo demasiado corto queda incierto aunque suene a médico', () => {
    const [t] = etiquetarTramos([tramo('corto', MEDICO, 1000)], huella)
    expect(t!.similitud).toBeGreaterThan(0.8)
    expect(t!.rol).toBe('incierto')
  })

  it('rechaza embeddings de distinta longitud', () => {
    expect(() => etiquetarTramos([tramo('x', [1, 0])], huella)).toThrow(/misma longitud/)
  })
})

describe('trazabilidad', () => {
  const tramos = etiquetarTramos(
    [tramo('t1', PACIENTE), tramo('t2', MEDICO), tramo('t3', PARECIDA)],
    crearHuella([tramo('e', MEDICO)]).debil
      ? crearHuella([tramo('e', MEDICO, 12000)])
      : crearHuella([tramo('e', MEDICO)]),
  )
  const r1 = nuevaRevision('ia', '2026-12-08T10:00:00Z', [
    { id: 'f1', texto: 'Refiere cefalea.', tramos: ['t1'] },
  ])

  it('la cadena de revisiones se verifica', () => {
    const r2 = nuevaRevision('dra.perez', '2026-12-08T10:05:00Z', r1.frases, r1)
    expect(verificarCadena([r1, r2])).toBe(true)
  })

  it('detecta una revisión alterada', () => {
    const r2 = nuevaRevision('dra.perez', '2026-12-08T10:05:00Z', r1.frases, r1)
    const alterada = { ...r1, frases: [{ id: 'f1', texto: 'Niega cefalea.', tramos: ['t1'] }] }
    expect(verificarCadena([alterada, r2])).toBe(false)
  })

  it('detecta revisiones reordenadas', () => {
    const r2 = nuevaRevision('dra.perez', '2026-12-08T10:05:00Z', r1.frases, r1)
    expect(verificarCadena([r2, r1])).toBe(false)
  })

  it('no aprueba frases sin cita (causa exacta)', () => {
    const r = nuevaRevision('ia', 'x', [{ id: 'f2', texto: 'Sin respaldo.', tramos: [] }])
    expect(problemasDeAprobacion(r, tramos).map((p) => p.codigo)).toEqual(['frase_sin_cita'])
    expect(() => aprobar(r, tramos, 'dra.perez', 'y')).toThrow(/frase_sin_cita/)
  })

  it('no aprueba citas a tramos inexistentes ni a voz incierta', () => {
    const r = nuevaRevision('ia', 'x', [
      { id: 'f3', texto: 'a', tramos: ['no-existe'] },
      { id: 'f4', texto: 'b', tramos: ['t3'] },
    ])
    expect(problemasDeAprobacion(r, tramos).map((p) => p.codigo)).toEqual([
      'cita_inexistente',
      'tramo_incierto',
    ])
  })

  it('aprueba una nota completa y la liga al hash exacto', () => {
    const ap = aprobar(r1, tramos, 'dra.perez', '2026-12-08T10:10:00Z')
    expect(ap.revision.hash).toBe(r1.hash)
  })
})
