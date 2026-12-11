import { describe, expect, it } from 'vitest'
import { phoneLinkScreenError } from '../phone-screen-errors'

describe('phoneLinkScreenError', () => {
  it('link_expired → texto de enlace vencido (L-003)', () => {
    expect(phoneLinkScreenError('link_expired')).toContain('venció')
  })

  it('already_uploaded → ya se usó', () => {
    expect(phoneLinkScreenError('already_uploaded')).toContain('ya se usó')
  })

  it('código desconocido → genérico', () => {
    expect(phoneLinkScreenError('unexpected_code')).toMatch(/intentá de nuevo/i)
  })
})

/**
 * Mutación L-003: en phone-screen-errors.ts cambiá link_expired a otro texto
 * sin «venció». Este archivo debe fallar en el primer test.
 */
