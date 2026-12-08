import { describe, expect, it } from 'vitest'
import {
  aprobarConsulta,
  crearHuella,
  etiquetarTramos,
  nuevaRevision,
  problemasDeAprobacion,
  verificarCadena,
  type Tramo,
} from '../consulta'

// Voces simuladas: vectores de 4 dimensiones, sin audio ni datos reales.
const MEDICO = [1, 0, 0, 0]
const PACIENTE = [0, 0, 1, 0]
/** Un vector con el parecido (coseno) pedido a la voz del médico. */
const parecidoAMedico = (c: number): number[] => [c, Math.sqrt(1 - c * c), 0, 0]

const tramo = (id: string, emb: number[], ms = 6000, texto = id): Tramo => ({
  id,
  inicioMs: 0,
  finMs: ms,
  texto,
  embedding: emb,
})
const huellaSolida = crearHuella([tramo('e1', MEDICO, 12000)])
const roles = (r: { rol: string }[]) => r.map((t) => t.rol)

describe('huella de voz', () => {
  it('etiqueta médico y paciente en una consulta de dos voces', () => {
    const r = etiquetarTramos(
      [
        tramo('a', parecidoAMedico(0.95)),
        tramo('b', PACIENTE),
        tramo('c', parecidoAMedico(0.85)),
        tramo('d', [0, 0.1, 1, 0]),
      ],
      huellaSolida,
    )
    expect(roles(r)).toEqual(['medico', 'paciente', 'medico', 'paciente'])
  })

  it('un tramo entre las dos voces queda incierto, no se adivina (margen)', () => {
    // Mitad médico, mitad paciente: se parece lo mismo a las dos voces.
    const relleno = [0, 1, 2, 3, 4].flatMap((i) => [tramo('m' + i, MEDICO), tramo('p' + i, PACIENTE)])
    const r = etiquetarTramos([...relleno, tramo('x', [0.71, 0, 0.704, 0])], huellaSolida).slice(-1)
    expect(r[0]!.similitud).toBeGreaterThan(0.55) // lo frena el margen (ventaja ≈ 0,048 < 0,05), no el límite
    expect(r[0]!.rol).toBe('incierto')
  })

  it('un tramo que apenas se parece a la huella nunca es médico, aunque esté más cerca del médico (límite mínimo)', () => {
    const r = etiquetarTramos(
      [tramo('m', MEDICO), tramo('p', PACIENTE), tramo('raro', parecidoAMedico(0.5))],
      huellaSolida,
    )
    expect(r[2]!.similitud).toBeLessThan(0.55)
    expect(r[2]!.rol).toBe('incierto')
  })

  it('en una consulta sin paciente nadie queda como paciente (límite máximo)', () => {
    const solo = [0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6].map((c, i) => tramo('d' + i, parecidoAMedico(c)))
    const r = etiquetarTramos(solo, huellaSolida)
    expect(r.filter((t) => t.rol === 'paciente')).toEqual([])
    expect(r.some((t) => t.rol === 'incierto')).toBe(true)
  })

  it('un médico que habla mucho menos que el paciente sigue siendo médico', () => {
    const t = [tramo('m1', MEDICO), tramo('m2', parecidoAMedico(0.9))]
    for (let i = 0; i < 8; i++) t.push(tramo('p' + i, [0, 0.05 * (i % 3), 1, 0]))
    const r = etiquetarTramos(t, huellaSolida)
    expect(roles(r.slice(0, 2))).toEqual(['medico', 'medico'])
    expect(r.slice(2).every((x) => x.rol === 'paciente')).toBe(true)
  })

  it('un solo tramo lejano a la huella no se afirma paciente: puede ser el médico con ruido (mínimo de tramos)', () => {
    const solo = [0, 1, 2, 3, 4, 5].map((i) => tramo('d' + i, parecidoAMedico(0.95 - 0.02 * i)))
    const lejano = tramo('lejano', [0.3, 0, 0.954, 0]) // parecido 0,30 a la huella: pasa los límites
    const r = etiquetarTramos([...solo, lejano], huellaSolida)
    expect(r[6]!.similitud).toBeLessThan(0.45)
    expect(r[6]!.rol).toBe('incierto')
    const dos = etiquetarTramos([...solo, lejano, tramo('otro', [0.2, 0, 0.98, 0])], huellaSolida)
    expect(roles(dos.slice(6))).toEqual(['paciente', 'paciente'])
  })

  it('una huella con poca voz es débil y nunca afirma médico', () => {
    const corta = crearHuella([tramo('e', MEDICO, 3000)])
    expect(corta.debil).toBe(true)
    const r = etiquetarTramos([tramo('a', MEDICO), tramo('b', PACIENTE), tramo('c', PACIENTE)], corta)
    expect(roles(r)).toEqual(['incierto', 'paciente', 'paciente'])
  })

  it('un tramo demasiado corto queda incierto aunque suene a médico', () => {
    const r = etiquetarTramos([tramo('corto', MEDICO, 1000), tramo('p', PACIENTE)], huellaSolida)
    expect(r[0]!.similitud).toBeGreaterThan(0.9)
    expect(r[0]!.rol).toBe('incierto')
  })

  it('con un solo tramo no hay con qué comparar: incierto', () => {
    expect(roles(etiquetarTramos([tramo('solo', MEDICO)], huellaSolida))).toEqual(['incierto'])
  })

  it('rechaza embeddings de distinta longitud', () => {
    expect(() => etiquetarTramos([tramo('x', [1, 0])], huellaSolida)).toThrow(/misma longitud/)
  })
})

describe('trazabilidad', () => {
  const tramos = etiquetarTramos(
    [tramo('t1', PACIENTE), tramo('t1b', PACIENTE), tramo('t2', MEDICO), tramo('t3', parecidoAMedico(0.5))],
    huellaSolida,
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
    expect(() => aprobarConsulta(r, tramos, [], [], 'dra.perez', 'y')).toThrow(/frase_sin_cita/)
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
    const ap = aprobarConsulta(r1, tramos, [], [], 'dra.perez', '2026-12-08T10:10:00Z')
    expect(ap.revision.hash).toBe(r1.hash)
  })
})
