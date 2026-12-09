import { nuevaRevision, type Frase, type Revision } from '@ichtys/clinical'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../subjects/phi-fields', () => ({ detectPossiblePii: (text: string) => (/\b\d{8}\b/.test(text) ? ['posible DNI'] : []) }))

import { crearEvolucionDeConsulta, type EvolucionStore } from '../evolucion'

/**
 * Crear la evolución de una consulta aprobada (docs/decisions/consulta-marco-legal.md). Cada rechazo se
 * prueba por su causa exacta: que no se escribió nada (ni evolución, ni vínculo, ni auditoría).
 */
const base = { orgId: 'org-1', studyId: 'study-1', subjectId: 'subject-1', protocolVisitLabels: ['Visita 1'] }
const FRASES: Frase[] = [
  { id: 'f1', texto: 'Refiere cefalea desde ayer.', tramos: ['t2'] },
  { id: 'f2', texto: 'Sin fiebre.', tramos: ['t2'] },
]

function memoria(opts: { aprobada?: boolean; approvedBy?: string; revisiones?: Revision[]; yaCreada?: boolean; vinculoRepetido?: boolean } = {}) {
  const rev1 = nuevaRevision('redactor', '2026-12-09T10:00:00.000Z', FRASES)
  const revisiones = opts.revisiones ?? [rev1]
  const evoluciones: Array<{ id: string; content: string; visitLabel: string | null; authorUserId: string }> = []
  const vinculos: Array<{ consultaId: string; evolutionId: string; revisionHash: string; createdBy: string }> = []
  const audits: Array<Record<string, unknown>> = []
  const store: EvolucionStore = {
    findConsulta: async (id) => (id === 'c1' ? { id: 'c1', tramos: [], avisos: [], createdBy: 'user_a' } : null),
    revisiones: async () => revisiones,
    aprobacion: async () => (opts.aprobada === false ? null : { revisionHash: rev1.hash, approvedBy: opts.approvedBy ?? 'user_a' }),
    evolucionDe: async () => (opts.yaCreada ? 'e0' : null),
    insertEvolucion: async (row) => {
      const evo = { id: `e${evoluciones.length + 1}`, ...row }
      evoluciones.push(evo)
      return { id: evo.id }
    },
    insertVinculo: async (row) => {
      if (opts.vinculoRepetido) return false
      vinculos.push(row)
      return true
    },
    audit: async (entry) => void audits.push(entry as unknown as Record<string, unknown>),
  }
  return { store, evoluciones, vinculos, audits, rev1 }
}

const run = (m: ReturnType<typeof memoria>, extra: Partial<Parameters<typeof crearEvolucionDeConsulta>[1]> = {}) =>
  crearEvolucionDeConsulta(m.store, { ...base, actorId: 'user_a', consultaId: 'c1', visitLabel: null, ...extra })

describe('crearEvolucionDeConsulta — lo que sí hace', () => {
  it('crea la evolución con exactamente las frases firmadas, a nombre de quien aprobó', async () => {
    const m = memoria()
    const r = await run(m, { visitLabel: 'Visita 1' })
    expect(r).toMatchObject({ status: 'created', evolutionId: 'e1', content: 'Refiere cefalea desde ayer.\nSin fiebre.' })
    expect(m.evoluciones).toEqual([{ id: 'e1', content: 'Refiere cefalea desde ayer.\nSin fiebre.', visitLabel: 'Visita 1', authorUserId: 'user_a' }])
  })

  it('liga la evolución a la consulta y a la revisión exacta que se firmó', async () => {
    const m = memoria()
    await run(m)
    expect(m.vinculos).toEqual([{ consultaId: 'c1', evolutionId: 'e1', revisionHash: m.rev1.hash, createdBy: 'user_a' }])
  })

  it('audita con ids y hash, sin el texto clínico, y también como cualquier otra evolución', async () => {
    const m = memoria()
    await run(m)
    expect(m.audits).toHaveLength(2)
    expect(m.audits[0]).toMatchObject({ action: 'consulta.evolution.create', resourceType: 'consulta', resourceId: 'c1', userId: 'user_a' })
    // Quien lea la auditoría por evolución ve esta evolución igual que las del POST.
    expect(m.audits[1]).toMatchObject({ action: 'evolution.create', resourceType: 'clinical_evolution', resourceId: 'e1', userId: 'user_a', metadata: { origin: 'consulta', consultaId: 'c1' } })
    expect(JSON.stringify(m.audits)).not.toContain('cefalea')
  })

  it('avisa de datos personales igual que la ruta de evoluciones', async () => {
    const m = memoria({ revisiones: [nuevaRevision('r', 'x', [{ id: 'f1', texto: 'DNI 12345678', tramos: ['t1'] }])] })
    m.store.aprobacion = async () => ({ revisionHash: m.rev1.hash, approvedBy: 'user_a' })
    const revisiones = await m.store.revisiones('c1')
    m.store.aprobacion = async () => ({ revisionHash: revisiones[0]!.hash, approvedBy: 'user_a' })
    const r = await run(m)
    expect(r).toMatchObject({ status: 'created', piiWarnings: ['posible DNI'] })
  })
})

describe('crearEvolucionDeConsulta — rechazos por su causa exacta (L-003)', () => {
  const nadaEscrito = (m: ReturnType<typeof memoria>) => {
    expect(m.evoluciones).toEqual([])
    expect(m.vinculos).toEqual([])
    expect(m.audits).toEqual([])
  }

  it('consulta inexistente → not_found', async () => {
    const m = memoria()
    expect(await run(m, { consultaId: 'otra' })).toEqual({ status: 'not_found' })
    nadaEscrito(m)
  })

  it('consulta sin aprobar → not_approved', async () => {
    const m = memoria({ aprobada: false })
    expect(await run(m)).toEqual({ status: 'not_approved' })
    nadaEscrito(m)
  })

  it('otro investigador, no el que aprobó → not_approver', async () => {
    const m = memoria({ approvedBy: 'user_a' })
    expect(await run(m, { actorId: 'user_b' })).toEqual({ status: 'not_approver' })
    nadaEscrito(m)
  })

  it('rótulo de visita fuera de la lista → invalid_visit_label', async () => {
    const m = memoria()
    expect(await run(m, { visitLabel: 'Visita inventada' })).toEqual({ status: 'invalid_visit_label' })
    nadaEscrito(m)
  })

  it('ya había una evolución de esta consulta → already_created', async () => {
    const m = memoria({ yaCreada: true })
    expect(await run(m)).toEqual({ status: 'already_created' })
    nadaEscrito(m)
  })

  it('el texto firmado fue alterado después (la cadena no cierra) → corrupt', async () => {
    const m = memoria()
    // El hash firmado SÍ está entre las revisiones, pero su texto ya no lo produce: solo `verificarCadena` lo detecta.
    const alterada = { ...m.rev1, frases: [{ id: 'f1', texto: 'Texto cambiado a escondidas.', tramos: ['t2'] }] }
    const roto = memoria({ revisiones: [alterada] })
    roto.store.aprobacion = async () => ({ revisionHash: m.rev1.hash, approvedBy: 'user_a' })
    expect(await run(roto)).toEqual({ status: 'corrupt' })
    nadaEscrito(roto)
  })

  it('el hash firmado no está entre las revisiones → corrupt', async () => {
    const m = memoria()
    m.store.aprobacion = async () => ({ revisionHash: 'a'.repeat(64), approvedBy: 'user_a' })
    expect(await run(m)).toEqual({ status: 'corrupt' })
    nadaEscrito(m)
  })

  it('si el vínculo ya existía lanza, para que la transacción deshaga la evolución', async () => {
    const m = memoria({ vinculoRepetido: true })
    await expect(run(m)).rejects.toThrow('consulta_evolucion_duplicada')
    expect(m.audits).toEqual([])
  })
})
