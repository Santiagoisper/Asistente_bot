import { describe, expect, it } from 'vitest'
import { aprobarConsultaInput, guardarRevisionInput } from '../schemas'

const HASH = 'a'.repeat(64)
const FRASE = { id: 'f1', texto: 'x', tramos: ['t1'] }

describe('lo que el navegador puede mandar (todo estricto)', () => {
  it('guardar acepta solo baseHash y frases', () => {
    expect(guardarRevisionInput.safeParse({ baseHash: HASH, frases: [FRASE] }).success).toBe(true)
  })

  it.each([
    ['tramos', { tramos: [{ id: 't1', rol: 'medico' }] }],
    ['rol', { rol: 'medico' }],
    ['autor', { autor: 'otro' }],
    ['fecha', { fecha: '2020-01-01' }],
    ['avisos', { avisos: [] }],
  ])('guardar rechaza un campo de más (%s) en vez de ignorarlo', (_n, extra) => {
    expect(guardarRevisionInput.safeParse({ baseHash: HASH, frases: [FRASE], ...extra }).success).toBe(false)
  })

  it('guardar rechaza campos de más dentro de una frase', () => {
    expect(guardarRevisionInput.safeParse({ baseHash: HASH, frases: [{ ...FRASE, rol: 'medico' }] }).success).toBe(false)
  })

  it('guardar rechaza un hash que no es sha256 y demasiadas frases', () => {
    expect(guardarRevisionInput.safeParse({ baseHash: 'zzz', frases: [] }).success).toBe(false)
    expect(guardarRevisionInput.safeParse({ baseHash: HASH, frases: Array.from({ length: 201 }, (_, i) => ({ ...FRASE, id: `f${i}` })) }).success).toBe(false)
  })

  it('aprobar acepta solo revisionHash y avisos de la lista cerrada', () => {
    expect(aprobarConsultaInput.safeParse({ revisionHash: HASH, confirmados: ['huella_debil'] }).success).toBe(true)
    expect(aprobarConsultaInput.safeParse({ revisionHash: HASH, confirmados: ['inventado'] }).success).toBe(false)
    expect(aprobarConsultaInput.safeParse({ revisionHash: HASH, confirmados: [], investigador: 'otro' }).success).toBe(false)
    expect(aprobarConsultaInput.safeParse({ revisionHash: HASH, confirmados: [], fecha: '2020-01-01' }).success).toBe(false)
    // El significado de la firma lo fija el servidor: mandarlo se rechaza, no se ignora.
    expect(aprobarConsultaInput.safeParse({ revisionHash: HASH, confirmados: [], meaning: 'otro' }).success).toBe(false)
  })
})
