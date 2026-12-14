import { describe, expect, it } from 'vitest'
import { createDelegationSchema } from '../delegation-schema'
import { DELEGATION_ERROR_TEXTS, ORIGIN_TEXTS, ROLE_TEXTS, TASK_TEXTS, formatDayKey, statusOn } from '../delegation-ui'

const valid = { userId: 'user-2', studyRole: 'pi', tasks: ['visitas'], validFrom: '2026-12-01' }

describe('createDelegationSchema', () => {
  it('acepta lo mínimo y completa fin y origen', () => {
    expect(createDelegationSchema.parse(valid)).toEqual({ ...valid, validUntil: null, origin: 'alphi' })
  })

  it.each([
    ['campo de más', { ...valid, notes: 'texto libre' }],
    ['rol fuera de la lista', { ...valid, studyRole: 'jefe' }],
    ['tarea fuera de la lista', { ...valid, tasks: ['cocinar'] }],
    ['sin tareas', { ...valid, tasks: [] }],
    ['tareas repetidas', { ...valid, tasks: ['visitas', 'visitas'] }],
    ['fecha inexistente', { ...valid, validFrom: '2026-02-30' }],
    ['fin anterior al inicio', { ...valid, validUntil: '2026-11-30' }],
    ['persona vacía', { ...valid, userId: '  ' }],
    ['origen desconocido', { ...valid, origin: 'otro' }],
  ])('rechaza: %s', (_name, body) => {
    expect(createDelegationSchema.safeParse(body).success).toBe(false)
  })

  it('acepta fin igual al inicio y el origen espejo del CRF', () => {
    expect(createDelegationSchema.safeParse({ ...valid, validUntil: '2026-12-01', origin: 'espejo_crf' }).success).toBe(true)
  })
})

describe('textos y ayudas', () => {
  it('cada rol, tarea y origen tiene su texto', () => {
    expect(Object.keys(ROLE_TEXTS).sort()).toEqual(['coordinacion', 'otro', 'pi', 'sub_i'])
    expect(Object.keys(TASK_TEXTS).sort()).toEqual(['consentimiento', 'evolucion', 'extracciones', 'medicacion', 'otras', 'visitas'])
    expect(ORIGIN_TEXTS.espejo_crf).toBe('Espejo del CRF')
  })

  it('ningún texto lleva el término que veta R7', () => {
    const all = JSON.stringify([ROLE_TEXTS, TASK_TEXTS, ORIGIN_TEXTS, DELEGATION_ERROR_TEXTS])
    expect(all.toLowerCase()).not.toContain('fir' + 'ma')
  })

  it('formatDayKey invierte sin tocar zonas horarias', () => {
    expect(formatDayKey('2026-12-14')).toBe('14/12/2026')
  })

  it('statusOn: antes de empezar, vigente (con los bordes incluidos) y vencida', () => {
    expect(statusOn('2026-12-14', { validFrom: '2026-12-15', validUntil: null })).toBe('upcoming')
    expect(statusOn('2026-12-14', { validFrom: '2026-12-14', validUntil: '2026-12-14' })).toBe('current')
    expect(statusOn('2026-12-14', { validFrom: '2026-01-01', validUntil: '2026-12-13' })).toBe('expired')
  })
})
