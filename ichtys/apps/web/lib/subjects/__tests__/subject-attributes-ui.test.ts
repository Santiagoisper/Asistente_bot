import { describe, expect, it } from 'vitest'
import { canRecordSubjectAttributes } from '../subject-attributes-permission'
import { recordSubjectAttributesSchema } from '../subject-attributes-schema'
import { ageInYearsOn, formatBirthMonth, isAcceptableBirthMonth, monthOf } from '../subject-attributes-ui'

describe('mes de nacimiento', () => {
  it('acepta un mes real, desde 1900, hasta el mes actual', () => {
    expect(isAcceptableBirthMonth('1970-03', '2026-12')).toBe(true)
    expect(isAcceptableBirthMonth('2026-12', '2026-12')).toBe(true)
    expect(isAcceptableBirthMonth('1900-01', '2026-12')).toBe(true)
  })
  it.each(['2027-01', '1899-12', '1970-00', '1970-13', '70-03', '1970-3', '1970-03-05', ''])('rechaza «%s»', (value) => {
    expect(isAcceptableBirthMonth(value, '2026-12')).toBe(false)
  })
  it('se escribe en palabras y el mes sale del día del centro', () => {
    expect(formatBirthMonth('1970-03')).toBe('marzo de 1970')
    expect(monthOf('2026-12-14')).toBe('2026-12')
  })
})

describe('edad a la fecha de una visita', () => {
  it('cuenta años cumplidos desde el mes de nacimiento', () => {
    expect(ageInYearsOn('1970-03', '2026-12-14')).toBe(56)
    expect(ageInYearsOn('1970-12', '2026-12-14')).toBe(56)
    expect(ageInYearsOn('1970-12', '2026-11-30')).toBe(55)
  })
})

describe('cuerpo de carga', () => {
  it('pide al menos un dato y no admite campos de más', () => {
    expect(recordSubjectAttributesSchema.safeParse({ sex: 'sin_dato' }).success).toBe(true)
    expect(recordSubjectAttributesSchema.safeParse({ birth: '1970-03' }).success).toBe(true)
    expect(recordSubjectAttributesSchema.safeParse({}).success).toBe(false)
    expect(recordSubjectAttributesSchema.safeParse({ sex: 'femenino', name: 'Ana' }).success).toBe(false)
  })
})

describe('quién carga (D-P1)', () => {
  const vigente = { userId: 'u1', tasks: ['visitas' as const], validFrom: '2026-01-01', validUntil: null }
  it('con delegaciones, solo quien tiene una vigente de visitas; ser administrador no alcanza', () => {
    expect(canRecordSubjectAttributes({ delegations: [vigente], userId: 'u1', today: '2026-12-14', canManageAccess: false })).toBe(true)
    expect(canRecordSubjectAttributes({ delegations: [vigente], userId: 'u2', today: '2026-12-14', canManageAccess: true })).toBe(false)
  })
  it('sin delegaciones, la administración de accesos', () => {
    expect(canRecordSubjectAttributes({ delegations: [], userId: 'u2', today: '2026-12-14', canManageAccess: true })).toBe(true)
    expect(canRecordSubjectAttributes({ delegations: [], userId: 'u2', today: '2026-12-14', canManageAccess: false })).toBe(false)
  })
})
