import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Base en memoria con una sola fila de perfil. `interleave` permite meter una
 * escritura ajena justo entre la lectura y la escritura de quien se prueba:
 * es lo que pasa cuando dos personas trabajan sobre el mismo sujeto a la vez.
 */
const store = vi.hoisted(() => ({
  row: null as null | { profileEncrypted: string; updatedAt: Date },
  interleave: null as null | (() => void),
  writes: 0,
  enforce: true,
  audits: [] as Array<Record<string, unknown>>,
  failAudit: false,
  looseWrites: 0,
}))

vi.mock('@ichtys/db', async (importOriginal) => {
  const original = await importOriginal<typeof import('@ichtys/db')>()
  const update = (via: 'db' | 'tx') => () => ({
      set: (values: { profileEncrypted: string; updatedAt: Date }) => ({
        where: (condition: unknown) => {
          const run = async () => {
            const expected = (condition as { __expected?: Date } | undefined)?.__expected
            const pending = store.interleave
            store.interleave = null
            pending?.()
            if (!store.row) return []
            // La base solo escribe si la fila sigue como se la leyó.
            if (store.enforce && expected && store.row.updatedAt.getTime() !== expected.getTime()) return []
            store.row = { profileEncrypted: values.profileEncrypted, updatedAt: values.updatedAt }
            store.writes += 1
            if (via === 'db') store.looseWrites += 1
            return [{ subjectId: 'subject-1' }]
          }
          return { returning: run }
        },
      }),
    })
  // La transacción: por acá entran el perfil y su registro de auditoría.
  const tx = {
    // Lectura con la fila bloqueada, dentro de la transacción de quien llama.
    select: () => ({ from: () => ({ where: () => ({ for: async () => (store.row ? [{ ...store.row }] : []) }) }) }),
    update: update('tx'),
    insert: (table: unknown) => ({
      values: async (values: Record<string, unknown>) => {
        if (table !== original.auditLogs) throw new Error('unexpected table')
        if (store.failAudit) throw new Error('audit insert failed')
        store.audits.push(values)
      },
    }),
  }
  const db = {
    transaction: async <T,>(work: (handle: typeof tx) => Promise<T>) => work(tx),
    query: { patientProfiles: { findFirst: async () => (store.row ? { ...store.row } : undefined) } },
    select: () => ({ from: () => ({ where: () => ({ limit: async () => (store.row ? [{ ...store.row }] : []) }) }) }),
    update: update('db'),
  }
  return { ...original, db }
})

// La condición "la fila sigue como la leí" se marca para que la base en memoria la pueda evaluar.
vi.mock('../profile-version', () => ({
  whereProfileUnchanged: (_scope: unknown, expected: Date) => ({ __expected: expected }),
  nextVersion: (previous: Date) => new Date(Math.max(Date.now(), previous.getTime() + 1)),
}))

import { parsePatientProfile, type PatientProfile } from '@ichtys/clinical'
import { decryptProfileJson, encryptProfileJson } from '../phi-fields'
import { db } from '@ichtys/db'
import { retireVoidedOriginFacts } from '../voided-origin-retire-service'
import { confirmProfileProposal, loadPatientProfile, ProfileConflictError, ProfileUnreadableError, rejectProfileProposal, retireProposalOfVoidedEvolution, updatePatientProfile } from '../patient-profile-service'

const scope = { orgId: 'org-1', studyId: 'study-1', subjectId: 'subject-1' }
const audit = (next: PatientProfile) => ({ action: 'profile.update' as const, orgId: 'org-1', studyId: 'study-1', userId: 'user_1', resourceType: 'subject', resourceId: 'subject-1', metadata: { source: 'test', labCount: next.labs.length } })
const savedKey = process.env.PHI_ENCRYPTION_KEY
const lab = (name: string, value: number) => ({ name, value, unit: 'mg/dL' })
const stored = (): PatientProfile => parsePatientProfile(decryptProfileJson(store.row!.profileEncrypted))
const writeDirectly = (profile: PatientProfile) => {
  store.row = { profileEncrypted: encryptProfileJson(profile as Record<string, unknown>), updatedAt: new Date(store.row!.updatedAt.getTime() + 5) }
}
const addLab = (name: string, value: number) => (current: PatientProfile): PatientProfile => ({ ...current, labs: [...current.labs, lab(name, value)] })

beforeAll(() => {
  process.env.PHI_ENCRYPTION_KEY = '0f1e2d3c4b5a69788796a5b4c3d2e1f0'.repeat(2)
})
afterAll(() => {
  if (savedKey === undefined) delete process.env.PHI_ENCRYPTION_KEY
  else process.env.PHI_ENCRYPTION_KEY = savedKey
})
beforeEach(() => {
  store.row = { profileEncrypted: encryptProfileJson(parsePatientProfile({}) as Record<string, unknown>), updatedAt: new Date('2026-11-11T10:00:00.000Z') }
  store.interleave = null
  store.writes = 0
  store.enforce = true
  store.audits.length = 0
  store.failAudit = false
  store.looseWrites = 0
})

describe('perfil del sujeto — escritura cuando dos personas trabajan a la vez', () => {
  it('sin nadie más escribiendo, aplica el cambio una vez', async () => {
    const result = await updatePatientProfile(scope, addLab('Glucosa', 92), audit)
    expect(result.labs.map((entry) => entry.name)).toEqual(['Glucosa'])
    expect(stored().labs.map((entry) => entry.name)).toEqual(['Glucosa'])
    expect(store.writes).toBe(1)
    // R3: el perfil y su registro entran por la transacción; el registro lleva conteos, no valores.
    expect(store.looseWrites).toBe(0)
    expect(store.audits).toEqual([{ action: 'profile.update', organizationId: 'org-1', studyId: 'study-1', userId: 'user_1', resourceType: 'subject', resourceId: 'subject-1', metadata: { source: 'test', labCount: 1 } }])
    expect(JSON.stringify(store.audits)).not.toContain('Glucosa')
  })

  it('si otra persona escribió en el medio, no pisa su trabajo: vuelve a leer y aplica el cambio encima', async () => {
    store.interleave = () => writeDirectly({ ...stored(), labs: [lab('Hemoglobina', 13.5)] })
    const result = await updatePatientProfile(scope, addLab('Glucosa', 92), audit)
    expect(stored().labs.map((entry) => entry.name).sort()).toEqual(['Glucosa', 'Hemoglobina'])
    expect(result.labs).toHaveLength(2)
    // El intento que perdió la carrera no escribió: un solo registro, con lo que quedó guardado.
    expect(store.audits).toHaveLength(1)
    expect(store.audits[0]).toMatchObject({ metadata: { labCount: 2 } })
  })

  it('cada escritura deja una marca de tiempo posterior a la anterior, aunque caigan en el mismo milisegundo', async () => {
    const before = store.row!.updatedAt.getTime()
    vi.useFakeTimers({ now: before })
    try {
      await updatePatientProfile(scope, addLab('Glucosa', 92), audit)
    } finally {
      vi.useRealTimers()
    }
    expect(store.row!.updatedAt.getTime()).toBeGreaterThan(before)
  })

  it('si la fila cambia en cada intento, avisa en vez de guardar a ciegas', async () => {
    const collide = () => {
      writeDirectly({ ...stored(), lastUpdatedAt: new Date().toISOString() })
      store.interleave = collide
    }
    store.interleave = collide
    await expect(updatePatientProfile(scope, addLab('Glucosa', 92), audit)).rejects.toBeInstanceOf(ProfileConflictError)
    expect(stored().labs).toEqual([])
    expect(store.audits).toHaveLength(0)
  })

  it('si el registro de auditoría no se puede escribir, el cambio no se da por hecho', async () => {
    store.failAudit = true
    await expect(updatePatientProfile(scope, addLab('Glucosa', 92), audit)).rejects.toThrow('audit insert failed')
    expect(store.audits).toHaveLength(0)
  })

  it('un sujeto sin fila de perfil no se da por guardado', async () => {
    store.row = null
    await expect(updatePatientProfile(scope, addLab('Glucosa', 92), audit)).rejects.toMatchObject({ name: 'ProfileMissingError' })
    expect(await loadPatientProfile(scope)).toMatchObject({ labs: [] })
  })

  it('el cambio puede ser asíncrono y se vuelve a calcular sobre lo último leído', async () => {
    const seen: number[] = []
    store.interleave = () => writeDirectly({ ...stored(), labs: [lab('Urea', 30)] })
    await updatePatientProfile(scope, async (current) => {
      seen.push(current.labs.length)
      return addLab('Creatinina', 0.9)(current)
    }, audit)
    expect(seen).toEqual([0, 1])
  })

  it('la revisión de laboratorio anterior usa la misma escritura: no pisa lo que otro confirmó en el medio', async () => {
    const { confirmLabOcrReview, rejectLabOcrReview } = await import('../lab-review-service')
    writeDirectly({ ...stored(), pendingLabReview: { requiresHumanReview: true, extractedAt: '2026-11-11T10:00:00.000Z', labs: [lab('Glucosa', 92)], redactedSourcePreview: '' } })
    store.interleave = () => writeDirectly({ ...stored(), labs: [lab('Hemoglobina', 13.5)] })
    const confirmAudit = (facts: { labCount: number }) => ({ action: 'lab.confirm' as const, orgId: 'org-1', resourceId: 'subject-1', metadata: facts })
    const profile = await confirmLabOcrReview({ ...scope, audit: confirmAudit })
    // El registro sale con lo que de verdad quedó guardado (dos valores), en la misma transacción.
    expect(store.audits).toEqual([expect.objectContaining({ action: 'lab.confirm', metadata: { labCount: 2 } })])
    expect(profile.labs.map((entry) => entry.name).sort()).toEqual(['Glucosa', 'Hemoglobina'])
    expect(stored().pendingLabReview).toBeUndefined()
    // Ya no hay nada pendiente: rechazar avisa y no escribe.
    const writes = store.writes
    await expect(rejectLabOcrReview({ ...scope, audit: () => ({ action: 'lab.reject' as const, orgId: 'org-1' }) })).rejects.toMatchObject({ code: 'no_pending_review' })
    expect(store.writes).toBe(writes)
    expect(store.audits).toHaveLength(1)
  })
})

/** Lo que se extrajo de una evolución y espera a que una persona lo confirme. */
const proposal = (evolutionId: string, name: string, value: number) => ({
  requiresHumanReview: true as const,
  evolutionId,
  extractedAt: '2026-11-12T12:00:00.000Z',
  facts: { labs: [lab(name, value)], medications: [{ name: 'Metformina' }], conditions: [] },
  fieldConfidence: { labs: { [name.toLowerCase()]: 'medium' as const } },
})

describe('perfil del sujeto — lo que se extrae de una evolución espera a una persona (R6)', () => {
  const EVO = '11111111-1111-4111-8111-111111111111'
  const OTHER = '22222222-2222-4222-8222-222222222222'
  const pendingLabReview = { requiresHumanReview: true as const, extractedAt: '2026-11-11T10:00:00.000Z', labs: [lab('Urea', 30)], redactedSourcePreview: '' }
  const who = { ...scope, userId: 'user_md' }

  it('mientras nadie la acepta, la propuesta no forma parte de los datos del perfil', async () => {
    writeDirectly({ ...stored(), pendingEvolutionProposals: [proposal(EVO, 'HbA1c', 8.2)] })
    const profile = await loadPatientProfile(scope)
    expect(profile.labs).toEqual([])
    expect(profile.medications).toEqual([])
    expect(profile.pendingEvolutionProposals).toHaveLength(1)
  })

  it('aceptar pasa los datos al perfil, saca esa propuesta y conserva lo demás que espera revisión', async () => {
    const { confirmProfileProposal } = await import('../patient-profile-service')
    writeDirectly({ ...stored(), pendingLabReview, pendingEvolutionProposals: [proposal(EVO, 'HbA1c', 8.2), proposal(OTHER, 'Glucosa', 110)] })

    const profile = await confirmProfileProposal({ ...who, evolutionId: EVO })

    expect(profile.labs.map((entry) => entry.name)).toEqual(['HbA1c'])
    expect(profile.medications.map((entry) => entry.name)).toEqual(['Metformina'])
    expect(stored().pendingEvolutionProposals?.map((entry) => entry.evolutionId)).toEqual([OTHER])
    // La revisión de laboratorio pendiente no se pierde al aceptar otra cosa.
    expect(stored().pendingLabReview?.labs.map((entry) => entry.name)).toEqual(['Urea'])
    // El registro dice quién lo aceptó y que hubo confirmación humana; sin valores.
    expect(store.audits).toEqual([
      { action: 'profile.update', organizationId: 'org-1', studyId: 'study-1', userId: 'user_md', resourceType: 'subject', resourceId: 'subject-1', metadata: { source: 'evolution_extraction', evolutionId: EVO, automated: false, humanConfirmed: true, factCount: 2 } },
    ])
    expect(JSON.stringify(store.audits)).not.toContain('HbA1c')
    expect(store.looseWrites).toBe(0)
  })

  it('aceptar con el nombre del medicamento corregido: el perfil guarda el corregido y el registro solo cuenta cuántos', async () => {
    const { confirmProfileProposal } = await import('../patient-profile-service')
    writeDirectly({ ...stored(), pendingEvolutionProposals: [proposal(EVO, 'HbA1c', 8.2)] })

    const profile = await confirmProfileProposal({ ...who, evolutionId: EVO }, { medications: [{ from: 'Metformina', to: 'Ibuprofeno' }] })

    expect(profile.medications.map((entry) => entry.name)).toEqual(['Ibuprofeno'])
    expect(store.audits[0]!.metadata).toEqual({ source: 'evolution_extraction', evolutionId: EVO, automated: false, humanConfirmed: true, factCount: 2, editedByHuman: true, editedCount: 1 })
    expect(JSON.stringify(store.audits)).not.toContain('Ibuprofeno')
  })

  it('una corrección de un medicamento que la propuesta no tiene: no escribe nada y la propuesta sigue esperando', async () => {
    const { confirmProfileProposal } = await import('../patient-profile-service')
    writeDirectly({ ...stored(), pendingEvolutionProposals: [proposal(EVO, 'HbA1c', 8.2)] })

    await expect(confirmProfileProposal({ ...who, evolutionId: EVO }, { medications: [{ from: 'actril', to: 'X' }] })).rejects.toMatchObject({ code: 'invalid_proposal_edit' })

    expect(stored().pendingEvolutionProposals?.map((entry) => entry.evolutionId)).toEqual([EVO])
    expect((await loadPatientProfile(scope)).medications).toEqual([])
    expect(store.audits).toEqual([])
  })

  it('descartar deja el perfil como estaba y lo registra', async () => {
    const { rejectProfileProposal } = await import('../patient-profile-service')
    writeDirectly({ ...stored(), labs: [lab('Creatinina', 0.9)], pendingEvolutionProposals: [proposal(EVO, 'HbA1c', 8.2)] })

    const profile = await rejectProfileProposal({ ...who, evolutionId: EVO })

    expect(profile.labs.map((entry) => entry.name)).toEqual(['Creatinina'])
    expect(stored().pendingEvolutionProposals).toBeUndefined()
    expect(store.audits).toEqual([expect.objectContaining({ action: 'profile.proposal.reject', userId: 'user_md', metadata: { source: 'evolution_extraction', evolutionId: EVO, humanConfirmed: false } })])
  })

  it('sin propuesta para esa evolución: avisa, no escribe y no registra', async () => {
    const { confirmProfileProposal, rejectProfileProposal } = await import('../patient-profile-service')
    writeDirectly({ ...stored(), pendingEvolutionProposals: [proposal(OTHER, 'Glucosa', 110)] })
    const writes = store.writes

    await expect(confirmProfileProposal({ ...who, evolutionId: EVO })).rejects.toMatchObject({ code: 'no_pending_proposal' })
    await expect(rejectProfileProposal({ ...who, evolutionId: EVO })).rejects.toMatchObject({ code: 'no_pending_proposal' })
    expect(store.writes).toBe(writes)
    expect(store.audits).toHaveLength(0)
  })

  it('aceptar dos veces la misma propuesta no duplica nada', async () => {
    const { confirmProfileProposal } = await import('../patient-profile-service')
    writeDirectly({ ...stored(), pendingEvolutionProposals: [proposal(EVO, 'HbA1c', 8.2)] })
    await confirmProfileProposal({ ...who, evolutionId: EVO })
    await expect(confirmProfileProposal({ ...who, evolutionId: EVO })).rejects.toMatchObject({ code: 'no_pending_proposal' })
    expect(stored().labs).toHaveLength(1)
    expect(store.audits).toHaveLength(1)
  })
})

describe('D24 — la propuesta pendiente que salió de una evolución anulada', () => {
  const VOIDED = '11111111-1111-4111-8111-111111111111'
  const KEPT = '22222222-2222-4222-8222-222222222222'
  const retire = (evolutionId: string) =>
    db.transaction((tx) => retireProposalOfVoidedEvolution(tx as never, { ...scope, evolutionId, userId: 'user_1' }))

  it('se retira sola, deja las otras propuestas y lo que ya estaba en el perfil, y queda registrado por qué', async () => {
    writeDirectly({ ...stored(), labs: [lab('Creatinina', 0.9)], pendingEvolutionProposals: [proposal(VOIDED, 'HbA1c', 8.2), proposal(KEPT, 'Glucosa', 110)] })
    expect(await retire(VOIDED)).toBe(true)
    expect(stored().pendingEvolutionProposals?.map((entry) => entry.evolutionId)).toEqual([KEPT])
    expect(stored().labs.map((entry) => entry.name)).toEqual(['Creatinina'])
    expect(store.writes).toBe(1)
    expect(store.looseWrites).toBe(0)
    expect(store.audits).toHaveLength(1)
    expect(store.audits[0]).toMatchObject({ action: 'profile.proposal.reject', metadata: expect.objectContaining({ humanConfirmed: false, reason: 'evolution_voided' }) })
  })

  it('si de esa evolución no quedó nada pendiente, no escribe ni registra', async () => {
    writeDirectly({ ...stored(), pendingEvolutionProposals: [proposal(KEPT, 'Glucosa', 110)] })
    expect(await retire(VOIDED)).toBe(false)
    expect(store.writes).toBe(0)
    expect(store.audits).toHaveLength(0)
  })

  it('sin perfil guardado no hay nada que retirar', async () => {
    store.row = null
    expect(await retire(VOIDED)).toBe(false)
    expect(store.audits).toHaveLength(0)
  })

  it('si el perfil no se puede leer, tira: la anulación no sigue con una propuesta que quizá quedó', async () => {
    store.row = { profileEncrypted: 'esto-no-es-un-perfil', updatedAt: new Date('2026-11-11T10:00:00.000Z') }
    await expect(retire(VOIDED)).rejects.toBeInstanceOf(ProfileUnreadableError)
    expect(store.writes).toBe(0)
  })

  it('si el registro no se puede escribir, tira: quien llama deshace todo', async () => {
    writeDirectly({ ...stored(), pendingEvolutionProposals: [proposal(VOIDED, 'HbA1c', 8.2)] })
    store.failAudit = true
    await expect(retire(VOIDED)).rejects.toThrow('audit insert failed')
  })
})

/**
 * D24: lo retirado del perfil por venir de una evolución anulada es el rastro de una corrección.
 * Ninguna otra escritura del perfil lo puede perder.
 */
describe('D24 — lo retirado del perfil sobrevive a las demás escrituras', () => {
  const EVO = '11111111-1111-4111-8111-111111111111'
  const OTHER = '22222222-2222-4222-8222-222222222222'
  const who = { ...scope, userId: 'user_md' }
  const retiredFacts = [{ evolutionId: EVO, retiredAt: '2026-11-14T20:00:00.000Z', retiredBy: 'user_md', labs: [lab('Ferritina', 480)], medications: [{ name: 'Atorvastatina' }], conditions: ['Hipotiroidismo'] }]

  it('se guarda cifrado y se lee igual', () => {
    writeDirectly({ ...stored(), retiredFacts })
    expect(store.row!.profileEncrypted).not.toContain('Ferritina')
    expect(stored().retiredFacts).toEqual(retiredFacts)
  })

  it('aceptar una propuesta lo conserva', async () => {
    writeDirectly({ ...stored(), retiredFacts, pendingEvolutionProposals: [proposal(OTHER, 'Glucosa', 110)] })
    await confirmProfileProposal({ ...who, evolutionId: OTHER })
    expect(stored().retiredFacts).toEqual(retiredFacts)
    expect(stored().labs.map((entry) => entry.name)).toEqual(['Glucosa'])
  })

  it('descartar una propuesta lo conserva', async () => {
    writeDirectly({ ...stored(), retiredFacts, pendingEvolutionProposals: [proposal(OTHER, 'Glucosa', 110)] })
    await rejectProfileProposal({ ...who, evolutionId: OTHER })
    expect(stored().retiredFacts).toEqual(retiredFacts)
  })

  it('retirar la propuesta pendiente de otra evolución anulada lo conserva', async () => {
    writeDirectly({ ...stored(), retiredFacts, pendingEvolutionProposals: [proposal(OTHER, 'Glucosa', 110)] })
    await db.transaction((tx) => retireProposalOfVoidedEvolution(tx as never, { ...who, evolutionId: OTHER }))
    expect(stored().retiredFacts).toEqual(retiredFacts)
  })

  it('cualquier otra actualización del perfil lo conserva', async () => {
    writeDirectly({ ...stored(), retiredFacts })
    await updatePatientProfile(scope, addLab('Glucosa', 92), audit)
    expect(stored().retiredFacts).toEqual(retiredFacts)
  })
})

/** D24, 4 bis: el retiro escribe el perfil y su registro juntos, y el registro no lleva datos. */
describe('D24 — retirar del perfil lo que entró desde una evolución anulada', () => {
  const VOIDED = '11111111-1111-4111-8111-111111111111'
  const who = { ...scope, userId: 'user_md', evolutionId: VOIDED }
  const fromVoided = { name: 'Ferritina', value: 480, source: { kind: 'evolution' as const, evolutionId: VOIDED } }
  const seed = () => writeDirectly({ ...stored(), labs: [fromVoided, lab('Glucosa', 110)], medications: [{ name: 'Atorvastatina' }], conditions: ['Hipotiroidismo'] })

  it('saca lo que corresponde, lo conserva cifrado y deja un registro con cantidades', async () => {
    seed()
    const result = await retireVoidedOriginFacts({ ...who, medications: ['Atorvastatina'], conditions: [] })
    expect(result.removed).toEqual({ labs: 1, medications: 1, conditions: 0, age: false, bloodPressure: false })
    expect(stored().labs.map((entry) => entry.name)).toEqual(['Glucosa'])
    expect(stored().retiredFacts?.[0]).toMatchObject({ evolutionId: VOIDED, retiredBy: 'user_md' })
    expect(store.row!.profileEncrypted).not.toContain('Ferritina')
    expect(store.looseWrites).toBe(0)
    expect(store.audits).toHaveLength(1)
    expect(store.audits[0]).toMatchObject({
      action: 'profile.update',
      userId: 'user_md',
      resourceType: 'subject',
      resourceId: 'subject-1',
      metadata: { source: 'voided_origin_retire', evolutionId: VOIDED, humanConfirmed: true, labs: 1, medications: 1, conditions: 0, age: false, bloodPressure: false },
    })
  })

  it('el registro no lleva nombres ni valores de lo retirado', async () => {
    seed()
    await retireVoidedOriginFacts({ ...who, medications: ['Atorvastatina'], conditions: ['Hipotiroidismo'] })
    const text = JSON.stringify(store.audits)
    for (const leaked of ['Ferritina', '480', 'Atorvastatina', 'Hipotiroidismo']) expect(text).not.toContain(leaked)
  })

  it('si el registro no se puede escribir, el perfil no cambia', async () => {
    seed()
    store.failAudit = true
    await expect(retireVoidedOriginFacts(who)).rejects.toThrow('audit insert failed')
  })

  it('si otra persona escribe el perfil en el medio, se vuelve a aplicar sobre lo nuevo y la fecha del retiro es una sola', async () => {
    seed()
    store.interleave = () => writeDirectly({ ...stored(), labs: [...stored().labs, lab('Urea', 30)] })
    await retireVoidedOriginFacts(who)
    expect(stored().labs.map((entry) => entry.name)).toEqual(['Glucosa', 'Urea'])
    expect(stored().retiredFacts).toHaveLength(1)
    expect(store.audits).toHaveLength(1)
  })

  it('una revisión declarada vacía queda registrada como tal, para poder contarlas', async () => {
    writeDirectly({ ...stored(), labs: [lab('Glucosa', 110)] })
    await retireVoidedOriginFacts({ ...who, nothingToRetire: true })
    expect(stored().retiredFacts).toHaveLength(1)
    expect(store.audits[0]).toMatchObject({ metadata: { source: 'voided_origin_retire', labs: 0, medications: 0, conditions: 0, nothingToRetire: true } })
  })

  it('un retiro con algo que sacar no lleva esa marca', async () => {
    seed()
    await retireVoidedOriginFacts(who)
    expect((store.audits[0] as { metadata: Record<string, unknown> }).metadata).not.toHaveProperty('nothingToRetire')
  })

  it('sin nada que sacar y sin declararlo, no escribe nada', async () => {
    writeDirectly({ ...stored(), labs: [lab('Glucosa', 110)] })
    await expect(retireVoidedOriginFacts(who)).rejects.toMatchObject({ code: 'selection_required' })
    expect(store.writes).toBe(0)
    expect(store.audits).toHaveLength(0)
  })

  it('una elección que ya no está en el perfil no escribe nada', async () => {
    seed()
    await expect(retireVoidedOriginFacts({ ...who, medications: ['Enalapril'] })).rejects.toMatchObject({ code: 'not_in_profile' })
    expect(store.writes).toBe(0)
    expect(store.audits).toHaveLength(0)
  })
})
