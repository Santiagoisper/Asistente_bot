import { crearHuella, procesarConsulta, type Tramo } from '@ichtys/clinical'
import { describe, expect, it } from 'vitest'
import { aVista, marca } from '../vista'

const tramo = (id: string, emb: number[], ms = 6000): Tramo => ({ id, inicioMs: 61_000, finMs: 61_000 + ms, texto: `texto de ${id}`, embedding: emb })

describe('aVista — lo que llega al navegador', () => {
  it('no incluye la huella de voz (embedding) ni la similitud de ningún tramo', async () => {
    const r = await procesarConsulta({
      huella: crearHuella([tramo('e1', [1, 0, 0, 0], 12000)]),
      tramos: [tramo('a', [0.95, Math.sqrt(1 - 0.95 ** 2), 0, 0]), tramo('b', [0, 0, 1, 0])],
      redactor: () => [{ texto: 'Dato.', tramos: ['a'] }],
      autor: 'borrador-automatico',
      fecha: '2026-12-08T10:00:00.000Z',
    })
    const v = aVista(r)
    expect(v.tramos.length).toBe(2)
    for (const t of v.tramos) expect(Object.keys(t).sort()).toEqual(['finMs', 'id', 'inicioMs', 'rol', 'texto'])
    // Ni siquiera serializado aparece el vector: lo que viaja al navegador es JSON.
    expect(JSON.stringify(v)).not.toContain('embedding')
    expect(JSON.stringify(v)).not.toContain('similitud')
    expect(v.frases).toEqual([{ id: 'f1', texto: 'Dato.', tramos: ['a'] }])
  })

  it('copia las frases: editar la vista no altera el resultado original', async () => {
    const r = await procesarConsulta({
      huella: crearHuella([tramo('e1', [1, 0, 0, 0], 12000)]),
      tramos: [tramo('a', [1, 0, 0, 0])],
      redactor: () => [{ texto: 'Dato.', tramos: ['a'] }],
      autor: 'x',
      fecha: 'f',
    })
    const v = aVista(r)
    v.frases[0]!.tramos.push('zzz')
    expect(r.revision.frases[0]!.tramos).toEqual(['a'])
  })
})

describe('marca', () => {
  it.each([
    [0, '00:00'],
    [999, '00:00'],
    [61_000, '01:01'],
    [3_599_000, '59:59'],
    [-5, '00:00'],
  ])('%i ms → %s', (ms, esperado) => expect(marca(ms)).toBe(esperado))
})
