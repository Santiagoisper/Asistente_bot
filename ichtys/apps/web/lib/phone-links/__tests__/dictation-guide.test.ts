import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * La guía del teléfono reusa el filtro de #315 sobre la visita pendiente: corresponde + a revisar
 * (con lo que falta), nunca «no corresponde»; sin reglas, lista completa. Es acompañamiento: si
 * algo falla devuelve null y el micrófono sigue funcionando (dato faltante ≠ «no hay guía»).
 */
const mocks = vi.hoisted(() => ({
  peek: null as { organizationId: string; studyId: string; subjectId: string; purpose: string; expiresAt: Date } | null,
  schedule: { sheet: [], approved: true, rulesByName: new Map() },
  history: [] as Array<{ id: string; visitName: string; occurredOn: string | null }>,
  pending: null as null | { visitName: string; procedures: string[] },
  attributes: null as unknown,
  attributesFail: false,
  filter: null as unknown,
  peekCalls: 0,
  scheduleFail: false,
}))

vi.mock('../store', () => ({ peekPhoneLinkByTokenHash: async () => { mocks.peekCalls += 1; return mocks.peek } }))
vi.mock('../tokens', () => ({
  parsePhoneLinkToken: (raw: string) => (/^[A-Za-z0-9_-]+$/.test(raw) ? raw : null),
  hashPhoneLinkToken: (raw: string) => `hash-${raw}`,
}))
vi.mock('../../visitas/schedule', () => ({
  loadVisitSchedule: async () => {
    if (mocks.scheduleFail) throw new Error('db down')
    return mocks.schedule
  },
}))
vi.mock('../../visitas/visit-store', () => ({ listSubjectVisits: async () => mocks.history }))
vi.mock('../../visitas/visit-progress', () => ({
  computeVisitProgress: () =>
    mocks.pending
      ? [{ state: 'pending', visit: { name: mocks.pending.visitName, procedures: mocks.pending.procedures } }]
      : [],
  normalizeVisitName: (name: string) => name,
}))
vi.mock('../../visitas/procedure-filter', () => ({ buildProcedureFilter: () => mocks.filter }))
vi.mock('../../subjects/subject-attributes-service', () => ({
  getCurrentAttributes: async () => {
    if (mocks.attributesFail) throw new Error('boom')
    return mocks.attributes
  },
}))

import { loadDictationGuide } from '../dictation-guide'

const link = { organizationId: 'org-1', studyId: 'e1', subjectId: 's1', purpose: 'mic', expiresAt: new Date(Date.now() + 60_000) }

beforeEach(() => {
  mocks.peek = link
  mocks.schedule = { sheet: [], approved: true, rulesByName: new Map() }
  mocks.history = []
  mocks.pending = { visitName: 'Visita 2', procedures: ['Tensión arterial', 'Electrocardiograma'] }
  mocks.attributes = { sex: 'femenino', birth: '1990-05', arm: null }
  mocks.attributesFail = false
  mocks.filter = {
    corresponds: ['Tensión arterial'],
    needsReview: [{ procedure: 'Electrocardiograma', missing: ['sex'], missingLabel: 'sexo' }],
    notCorresponds: [{ procedure: 'Prueba genética', reason: 'solo rama experimental' }],
  }
  mocks.peekCalls = 0
  mocks.scheduleFail = false
})

describe('loadDictationGuide', () => {
  it('arma la guía de la visita pendiente: corresponden + a revisar con nota, nunca «no corresponde»', async () => {
    const guide = await loadDictationGuide('tok-valido')
    expect(guide?.visitName).toBe('Visita 2')
    expect(guide?.items).toEqual([
      { id: 'Tensión arterial', procedure: 'Tensión arterial', note: null },
      { id: 'Electrocardiograma', procedure: 'Electrocardiograma', note: 'Falta cargar sexo para decidir.' },
    ])
  })

  it('token inválido no consulta nada', async () => {
    await expect(loadDictationGuide('no válido!')).resolves.toBeNull()
    expect(mocks.peekCalls).toBe(0)
  })

  it('link inexistente, vencido o de otro propósito: sin guía (null), sin explotar', async () => {
    mocks.peek = null
    await expect(loadDictationGuide('tok-valido')).resolves.toBeNull()
    mocks.peek = { ...link, expiresAt: new Date(Date.now() - 1000) }
    await expect(loadDictationGuide('tok-valido')).resolves.toBeNull()
    mocks.peek = { ...link, purpose: 'consent' }
    await expect(loadDictationGuide('tok-valido')).resolves.toBeNull()
  })

  it('visita sin reglas: la lista completa, como la ficha', async () => {
    mocks.filter = null
    const guide = await loadDictationGuide('tok-valido')
    expect(guide?.items.map((item) => item.procedure)).toEqual(['Tensión arterial', 'Electrocardiograma'])
    expect(guide?.items.every((item) => item.note === null)).toBe(true)
  })

  it('sin atributos cargados la guía no se rompe (toda regla queda a revisar en el filtro)', async () => {
    mocks.attributesFail = true
    await expect(loadDictationGuide('tok-valido')).resolves.toMatchObject({ visitName: 'Visita 2' })
  })

  it('sin visita pendiente o con error de spec: null, nunca una guía a medias', async () => {
    mocks.pending = null
    await expect(loadDictationGuide('tok-valido')).resolves.toBeNull()
    mocks.pending = { visitName: 'Visita 2', procedures: [] }
    mocks.scheduleFail = true
    await expect(loadDictationGuide('tok-valido')).resolves.toBeNull()
  })
})
