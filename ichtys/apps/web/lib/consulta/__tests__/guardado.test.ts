import { nuevaRevision, type Aviso, type Frase, type Revision } from '@ichtys/clinical'
import { describe, expect, it } from 'vitest'
import { aprobarGuardada, crearConsulta, APROBACION_SIGNIFICADO, guardarRevision, type ConsultaGuardada, type ConsultaStore, type TramoGuardado } from '../guardado'

/**
 * Guardar y aprobar una consulta (docs/decisions/consulta-guardado.md). Se prueba el servicio con
 * una base en memoria que respeta lo que la base de verdad garantiza: filas únicas y solo agregar.
 */
const ORG = 'org-1'
const STUDY = 'study-1'
const SUBJECT = 'subject-1'
const base = { orgId: ORG, studyId: STUDY, subjectId: SUBJECT, now: new Date('2026-12-08T12:00:00Z') }

const TRAMOS: TramoGuardado[] = [
  { id: 't1', inicioMs: 0, finMs: 4000, texto: 'Buen día, ¿cómo se siente?', rol: 'medico' },
  { id: 't2', inicioMs: 4000, finMs: 9000, texto: 'Me duele la cabeza desde ayer.', rol: 'paciente' },
  { id: 't3', inicioMs: 9000, finMs: 11000, texto: 'mmm', rol: 'incierto' },
]
const FRASES_OK: Frase[] = [{ id: 'f1', texto: 'Refiere cefalea desde ayer.', tramos: ['t2'] }]

function memoria(avisos: Aviso[] = []) {
  const consultas = new Map<string, ConsultaGuardada & { createdBy: string }>()
  const revisiones: Array<{ consultaId: string; revision: Revision; createdBy: string }> = []
  const aprobaciones: Array<{ consultaId: string; revisionHash: string; avisosConfirmados: Aviso[]; approvedBy: string; approvedAt: Date; meaning: string }> = []
  const audits: Array<Record<string, unknown>> = []
  const store: ConsultaStore = {
    insertConsulta: async ({ tramos, avisos: a, createdBy }) => {
      const id = `c${consultas.size + 1}`
      consultas.set(id, { id, tramos, avisos: a, createdBy })
      return id
    },
    findConsulta: async (id) => consultas.get(id) ?? null,
    revisiones: async (id) => revisiones.filter((r) => r.consultaId === id).map((r) => r.revision),
    insertRevision: async (consultaId, revision, createdBy) => {
      // Únicos: (consulta, número) y (consulta, hash previo).
      if (revisiones.some((r) => r.consultaId === consultaId && (r.revision.numero === revision.numero || r.revision.hashPrevio === revision.hashPrevio))) return false
      revisiones.push({ consultaId, revision, createdBy })
      return true
    },
    hasAprobacion: async (id) => aprobaciones.some((a) => a.consultaId === id),
    insertAprobacion: async (row) => {
      if (aprobaciones.some((a) => a.consultaId === row.consultaId)) return false
      aprobaciones.push(row)
      return true
    },
    audit: async (entry) => void audits.push(entry as unknown as Record<string, unknown>),
  }
  return { store, consultas, revisiones, aprobaciones, audits, avisos }
}

async function conConsulta(opts: { avisos?: Aviso[]; frases?: Frase[]; tramos?: TramoGuardado[] } = {}) {
  const m = memoria()
  const revision = nuevaRevision('redactor', '2026-12-08T10:00:00.000Z', opts.frases ?? FRASES_OK)
  const { consultaId } = await crearConsulta(m.store, {
    ...base,
    actorId: 'user_a',
    resultado: { tramos: (opts.tramos ?? TRAMOS) as never, avisos: opts.avisos ?? [], revision },
  })
  return { ...m, consultaId, hash0: revision.hash }
}

describe('crearConsulta', () => {
  it('guarda los tramos sin huella de voz aunque el resultado los traiga', async () => {
    const m = memoria()
    const conHuella = TRAMOS.map((t) => ({ ...t, embedding: [0.1, 0.2], similitud: 0.9 }))
    await crearConsulta(m.store, { ...base, actorId: 'u', resultado: { tramos: conHuella as never, avisos: [], revision: nuevaRevision('r', 'x', FRASES_OK) } })
    const guardado = JSON.stringify([...m.consultas.values()])
    expect(guardado).not.toMatch(/embedding|similitud/)
    expect(Object.keys([...m.consultas.values()][0]!.tramos[0]!).sort()).toEqual(['finMs', 'id', 'inicioMs', 'rol', 'texto'])
  })

  it('rechaza una primera revisión que no es la primera de una cadena válida', async () => {
    const m = memoria()
    const primera = nuevaRevision('r', 'x', FRASES_OK)
    const segunda = nuevaRevision('r', 'y', FRASES_OK, primera)
    await expect(crearConsulta(m.store, { ...base, actorId: 'u', resultado: { tramos: TRAMOS as never, avisos: [], revision: segunda } })).rejects.toThrow('consulta_primera_revision_invalida')
    expect(m.consultas.size).toBe(0)
  })

  it('deja constancia sin texto clínico', async () => {
    const { audits } = await conConsulta()
    expect(audits).toHaveLength(1)
    expect(audits[0]).toMatchObject({ action: 'consulta.create', resourceType: 'consulta' })
    expect(JSON.stringify(audits)).not.toMatch(/cefalea|Me duele/)
  })
})

describe('guardarRevision', () => {
  it('agrega una revisión nueva encadenada, con quien guarda y la hora del servidor', async () => {
    const { store, revisiones, consultaId, hash0 } = await conConsulta()
    const r = await guardarRevision(store, { ...base, actorId: 'user_b', consultaId, baseHash: hash0, frases: [{ id: 'f1', texto: 'Cefalea desde ayer.', tramos: ['t2'] }] })
    expect(r.status).toBe('saved')
    expect(revisiones).toHaveLength(2)
    const nueva = revisiones[1]!.revision
    expect(nueva).toMatchObject({ numero: 2, autor: 'user_b', fecha: '2026-12-08T12:00:00.000Z', hashPrevio: hash0 })
    expect(r.status === 'saved' && r.hash).toBe(nueva.hash)
  })

  it('rechaza guardar sobre una revisión vieja (otra persona guardó antes)', async () => {
    const { store, revisiones, consultaId, hash0 } = await conConsulta()
    await guardarRevision(store, { ...base, actorId: 'a', consultaId, baseHash: hash0, frases: FRASES_OK })
    const tarde = await guardarRevision(store, { ...base, actorId: 'b', consultaId, baseHash: hash0, frases: FRASES_OK })
    expect(tarde).toEqual({ status: 'stale' })
    expect(revisiones).toHaveLength(2)
  })

  it('si la base rechaza la fila por carrera, dice stale y no audita', async () => {
    const { store, audits, consultaId, hash0 } = await conConsulta()
    const antes = audits.length
    const choque: ConsultaStore = { ...store, insertRevision: async () => false }
    expect(await guardarRevision(choque, { ...base, actorId: 'a', consultaId, baseHash: hash0, frases: FRASES_OK })).toEqual({ status: 'stale' })
    expect(audits.length).toBe(antes)
  })

  it('no edita una consulta ya aprobada', async () => {
    const { store, revisiones, consultaId, hash0 } = await conConsulta()
    await aprobarGuardada(store, { ...base, actorId: 'user_a', consultaId, revisionHash: hash0, confirmados: [] })
    const r = await guardarRevision(store, { ...base, actorId: 'a', consultaId, baseHash: hash0, frases: FRASES_OK })
    expect(r).toEqual({ status: 'already_approved' })
    expect(revisiones).toHaveLength(1)
  })

  it('no encuentra una consulta de otro sujeto o inexistente', async () => {
    const { store } = await conConsulta()
    expect(await guardarRevision(store, { ...base, actorId: 'a', consultaId: 'no-existe', baseHash: 'x', frases: [] })).toEqual({ status: 'not_found' })
  })

  it('una cadena adulterada en la base se detecta y no se sigue', async () => {
    const { store, revisiones, consultaId, hash0 } = await conConsulta()
    revisiones[0]!.revision = { ...revisiones[0]!.revision, frases: [{ id: 'f1', texto: 'otra cosa', tramos: ['t2'] }] }
    expect(await guardarRevision(store, { ...base, actorId: 'a', consultaId, baseHash: hash0, frases: FRASES_OK })).toEqual({ status: 'corrupt' })
  })

  it('guardar un borrador con problemas está permitido (aprobar, no)', async () => {
    const { store, consultaId, hash0 } = await conConsulta()
    const r = await guardarRevision(store, { ...base, actorId: 'a', consultaId, baseHash: hash0, frases: [{ id: 'f9', texto: 'Sin cita.', tramos: [] }] })
    expect(r.status).toBe('saved')
  })
})

describe('aprobarGuardada', () => {
  it('solo aprueba quien hizo la consulta: otro colega con el mismo rol recibe not_creator y no queda nada', async () => {
    const { store, aprobaciones, audits, consultaId, hash0 } = await conConsulta()
    const antes = audits.length
    const r = await aprobarGuardada(store, { ...base, actorId: 'user_colega', consultaId, revisionHash: hash0, confirmados: [] })
    expect(r).toEqual({ status: 'not_creator' })
    expect(aprobaciones).toHaveLength(0)
    expect(audits).toHaveLength(antes)
    // La causa es solo el autor: con quien creó la consulta, la misma llamada aprueba.
    expect(await aprobarGuardada(store, { ...base, actorId: 'user_a', consultaId, revisionHash: hash0, confirmados: [] })).toEqual({ status: 'approved', hash: hash0 })
  })

  it('aprueba la última revisión con quien aprueba y la hora del servidor, y la liga al hash exacto', async () => {
    const { store, aprobaciones, audits, consultaId, hash0 } = await conConsulta()
    const r = await aprobarGuardada(store, { ...base, actorId: 'user_a', consultaId, revisionHash: hash0, confirmados: [] })
    expect(r).toEqual({ status: 'approved', hash: hash0 })
    expect(aprobaciones).toEqual([{ meaning: 'aprobacion_responsable', consultaId, revisionHash: hash0, avisosConfirmados: [], approvedBy: 'user_a', approvedAt: base.now }])
    expect(audits.at(-1)).toMatchObject({ action: 'consulta.approve', userId: 'user_a' })
  })

  it('rechaza aprobar una pantalla vieja: se aprueba lo guardado, no lo que se vio', async () => {
    const { store, aprobaciones, consultaId, hash0 } = await conConsulta()
    await guardarRevision(store, { ...base, actorId: 'a', consultaId, baseHash: hash0, frases: [{ id: 'f1', texto: 'Cambió.', tramos: ['t2'] }] })
    expect(await aprobarGuardada(store, { ...base, actorId: 'user_a', consultaId, revisionHash: hash0, confirmados: [] })).toEqual({ status: 'stale' })
    expect(aprobaciones).toHaveLength(0)
  })

  it('bloquea citar una voz incierta (los roles salen de lo guardado)', async () => {
    const { store, aprobaciones, consultaId, hash0 } = await conConsulta({ frases: [{ id: 'f1', texto: 'x', tramos: ['t3'] }] })
    const r = await aprobarGuardada(store, { ...base, actorId: 'user_a', consultaId, revisionHash: hash0, confirmados: [] })
    expect(r).toEqual({ status: 'blocked', codigos: ['tramo_incierto'] })
    expect(aprobaciones).toHaveLength(0)
  })

  it('bloquea una frase sin cita y una cita inexistente', async () => {
    const sin = await conConsulta({ frases: [{ id: 'f1', texto: 'x', tramos: [] }] })
    expect(await aprobarGuardada(sin.store, { ...base, actorId: 'user_a', consultaId: sin.consultaId, revisionHash: sin.hash0, confirmados: [] })).toEqual({ status: 'blocked', codigos: ['frase_sin_cita'] })
    const falsa = await conConsulta({ frases: [{ id: 'f1', texto: 'x', tramos: ['t99'] }] })
    expect(await aprobarGuardada(falsa.store, { ...base, actorId: 'user_a', consultaId: falsa.consultaId, revisionHash: falsa.hash0, confirmados: [] })).toEqual({ status: 'blocked', codigos: ['cita_inexistente'] })
  })

  it('exige confirmar los avisos que lo piden, y guarda cuáles se confirmaron', async () => {
    const { store, aprobaciones, consultaId, hash0 } = await conConsulta({ avisos: ['huella_debil'] })
    const sin = await aprobarGuardada(store, { ...base, actorId: 'user_a', consultaId, revisionHash: hash0, confirmados: [] })
    expect(sin).toEqual({ status: 'blocked', codigos: ['aviso_sin_confirmar:huella_debil'] })
    const con = await aprobarGuardada(store, { ...base, actorId: 'user_a', consultaId, revisionHash: hash0, confirmados: ['huella_debil'] })
    expect(con.status).toBe('approved')
    expect(aprobaciones[0]!.avisosConfirmados).toEqual(['huella_debil'])
  })

  it('no confirma un aviso que la consulta no tiene (se ignora, no se inventa)', async () => {
    const { store, aprobaciones, consultaId, hash0 } = await conConsulta()
    await aprobarGuardada(store, { ...base, actorId: 'user_a', consultaId, revisionHash: hash0, confirmados: ['huella_debil'] })
    expect(aprobaciones[0]!.avisosConfirmados).toEqual([])
  })

  it('no aprueba dos veces', async () => {
    const { store, aprobaciones, audits, consultaId, hash0 } = await conConsulta()
    await aprobarGuardada(store, { ...base, actorId: 'user_a', consultaId, revisionHash: hash0, confirmados: [] })
    const n = audits.length
    expect(await aprobarGuardada(store, { ...base, actorId: 'user_a', consultaId, revisionHash: hash0, confirmados: [] })).toEqual({ status: 'already_approved' })
    expect(aprobaciones).toHaveLength(1)
    expect(audits).toHaveLength(n)
  })

  it('si la base dice que ya estaba aprobada (carrera), no audita', async () => {
    const { store, audits, consultaId, hash0 } = await conConsulta()
    const n = audits.length
    const choque: ConsultaStore = { ...store, insertAprobacion: async () => false }
    expect(await aprobarGuardada(choque, { ...base, actorId: 'user_a', consultaId, revisionHash: hash0, confirmados: [] })).toEqual({ status: 'already_approved' })
    expect(audits).toHaveLength(n)
  })

  it('una consulta sin revisiones o con la cadena rota no se aprueba', async () => {
    const { store, revisiones, consultaId, hash0 } = await conConsulta()
    revisiones[0]!.revision = { ...revisiones[0]!.revision, autor: 'otro' }
    expect(await aprobarGuardada(store, { ...base, actorId: 'user_a', consultaId, revisionHash: hash0, confirmados: [] })).toEqual({ status: 'corrupt' })
    revisiones.length = 0
    expect(await aprobarGuardada(store, { ...base, actorId: 'user_a', consultaId, revisionHash: hash0, confirmados: [] })).toEqual({ status: 'corrupt' })
  })

  it('el registro de auditoría no lleva texto clínico', async () => {
    const { store, audits, consultaId, hash0 } = await conConsulta()
    await guardarRevision(store, { ...base, actorId: 'a', consultaId, baseHash: hash0, frases: FRASES_OK })
    expect(JSON.stringify(audits)).not.toMatch(/cefalea|Me duele|Buen día/)
  })
})

describe('significado de la firma (21 CFR 11.50)', () => {
  it('la aprobación guarda el significado de una lista cerrada, que fija el servidor', async () => {
    const c = await conConsulta()
    const r = await aprobarGuardada(c.store, { ...base, consultaId: c.consultaId, actorId: 'user_a', revisionHash: c.hash0, confirmados: [] })
    expect(r.status).toBe('approved')
    expect(c.aprobaciones[0]!.meaning).toBe('aprobacion_responsable')
    expect(APROBACION_SIGNIFICADO).toBe('aprobacion_responsable')
    expect(c.audits.find((a) => a.action === 'consulta.approve')).toMatchObject({ metadata: { meaning: 'aprobacion_responsable' } })
  })
})
