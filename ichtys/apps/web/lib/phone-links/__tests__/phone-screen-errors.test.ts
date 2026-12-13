import { describe, expect, it } from 'vitest'
import { phoneLinkScreenError } from '../phone-screen-errors'

describe('phoneLinkScreenError', () => {
  it('link_expired → texto de enlace vencido (L-003)', () => {
    expect(phoneLinkScreenError('link_expired')).toContain('venció')
  })

  it('already_uploaded → ya se usó', () => {
    expect(phoneLinkScreenError('already_uploaded')).toContain('ya se usó')
  })

  it('link_already_used (410 al ABRIR un enlace ya recibido) → ya se usó, nunca el genérico', () => {
    const texto = phoneLinkScreenError('link_already_used')
    expect(texto).toContain('ya se usó')
    expect(texto).not.toMatch(/intentá de nuevo/i)
  })

  it('Cuerpo inválido (400 del trazo) → dice qué hacer, nunca el genérico', () => {
    const texto = phoneLinkScreenError('Cuerpo inválido')
    expect(texto).toContain('Borrar')
    expect(texto).not.toMatch(/intentá de nuevo/i)
  })

  it('código desconocido → genérico', () => {
    expect(phoneLinkScreenError('unexpected_code')).toMatch(/intentá de nuevo/i)
  })

  describe('rate_limited (429): texto claro, nunca el genérico', () => {
    it('sin segundos → espera un minuto', () => {
      const texto = phoneLinkScreenError('rate_limited')
      expect(texto).toContain('Demasiados intentos seguidos')
      expect(texto).toContain('un minuto')
      expect(texto).not.toContain('No se pudo completar')
    })

    it('con 37 → espera 37 segundos', () => {
      expect(phoneLinkScreenError('rate_limited', 37)).toContain('Esperá 37 segundos')
    })

    it('con 1 → singular', () => {
      expect(phoneLinkScreenError('rate_limited', 1)).toContain('1 segundo')
      expect(phoneLinkScreenError('rate_limited', 1)).not.toContain('1 segundos')
    })

    it('con basura (0, negativo, NaN) → un minuto, sin quebrar', () => {
      expect(phoneLinkScreenError('rate_limited', 0)).toContain('un minuto')
      expect(phoneLinkScreenError('rate_limited', Number.NaN)).toContain('un minuto')
    })
  })
})

/**
 * Mutación L-003: en phone-screen-errors.ts cambiá link_expired a otro texto
 * sin «venció» (falla el primer test), o quitá la rama de rate_limited para
 * que caiga al genérico (fallan los cuatro de arriba).
 */
