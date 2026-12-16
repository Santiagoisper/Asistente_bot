import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * /dictado con el buscador de pacientes: un fallo de la consulta muestra el error de carga (nunca
 * un «no hay pacientes» falso), y quien no puede ver sujetos no recibe buscador ni códigos.
 */
const state = vi.hoisted(() => ({
  ctx: { orgId: 'org-1', studyScope: { mode: 'all' }, canSeeSubjects: true } as never,
  subjects: [] as Array<{ subjectId: string; studyId: string; subjectCode: string; studyName: string }> | null,
  failSubjects: false,
}))

vi.mock('../../../../lib/flags', () => ({ isOsEnabled: () => true }))
vi.mock('../../../../lib/os/context', () => ({ getOsContext: async () => state.ctx }))
vi.mock('../../../../lib/os/org-settings', () => ({ loadOrgTimeZone: async () => 'America/Argentina/Buenos_Aires' }))
const agenda = vi.hoisted(() => ({ entries: 'one' as 'one' | 'none' }))

vi.mock('../../../../lib/agenda/agenda-service', () => ({
  // Como el servicio real: sin permiso para ver sujetos, el turno viene sin subjectId.
  listAgendaDay: async ({ includeSubjects }: { includeSubjects: boolean }) =>
    agenda.entries === 'none'
      ? []
      : [
          {
            id: 't1', studyId: 'e1', subjectId: includeSubjects ? 's1' : null, status: 'scheduled', startsAt: new Date('2026-12-16T10:00:00Z'),
          },
        ],
}))
vi.mock('../../../../lib/agenda/agenda-view', () => ({ toAgendaCard: () => ({ time: '10:00', subjectCode: 'GZBO-001', studyLabel: 'Alfa', kind: 'visit' }) }))
vi.mock('../../../../components/dictation/unassigned-audios-panel', () => ({ UnassignedAudiosPanel: () => <div data-testid="unassigned" /> }))
// El panel real es un Client Component (no se importa desde un test de página server): el stub
// muestra qué pacientes recibió, que es lo que esta página tiene que garantizar.
vi.mock('../../../../components/dictation/pick-subject-panel', () => ({
  PickSubjectPanel: ({ subjects }: { subjects: Array<{ subjectId: string; studyId: string; subjectCode: string }> }) => (
    <div data-pick-subject-panel="">
      {subjects.map((s) => (
        <a key={s.subjectId} href={`/studies/${s.studyId}/subjects/${s.subjectId}`}>
          {s.subjectCode}
        </a>
      ))}
    </div>
  ),
}))
vi.mock('../../../../lib/dictation/pick-subject', () => ({
  listDictatableSubjects: async () => {
    if (state.failSubjects) throw new Error('boom')
    return state.subjects ?? []
  },
}))

import DictadoPage from '../page'

async function render(): Promise<string> {
  return renderToStaticMarkup(await DictadoPage())
}

beforeEach(() => {
  state.ctx = { orgId: 'org-1', studyScope: { mode: 'all' }, canSeeSubjects: true } as never
  state.subjects = []
  state.failSubjects = false
  agenda.entries = 'one'
})

describe('dictado: buscador de pacientes', () => {
  it('si la consulta de pacientes falla, muestra el error de carga y no un vacío falso', async () => {
    state.failSubjects = true
    const html = await render()
    expect(html).toContain('No se pudo cargar la lista de pacientes')
    expect(html).not.toContain('Todavía no hay pacientes')
  })

  it('sin ningún paciente en el alcance, estado vacío con acción hacia Protocolos', async () => {
    state.subjects = []
    const html = await render()
    expect(html).toContain('Todavía no hay pacientes')
    expect(html).toContain('Ir a Protocolos')
  })

  it('con pacientes, dibuja el buscador y a ellos por código y protocolo', async () => {
    state.subjects = [{ subjectId: 's2', studyId: 'e1', subjectCode: 'GZBO-002', studyName: 'Alfa' }]
    const html = await render()
    expect(html).toContain('Buscar otro paciente')
    expect(html).toContain('GZBO-002')
    expect(html).toContain('/studies/e1/subjects/s2')
    // El vacío de turnos ya no empuja a Protocolos: el buscador está justo abajo.
    expect(html).not.toContain('abrilo desde su protocolo')
  })

  it('sin permiso para ver sujetos no hay buscador ni códigos de sujeto', async () => {
    state.ctx = { orgId: 'org-1', studyScope: { mode: 'all' }, canSeeSubjects: false } as never
    state.subjects = [{ subjectId: 's2', studyId: 'e1', subjectCode: 'GZBO-002', studyName: 'Alfa' }]
    const html = await render()
    expect(html).not.toContain('Buscar otro paciente')
    expect(html).not.toMatch(/GZBO-00/)
  })

  it('sin turnos pero con pacientes, el vacío de turnos guía al buscador (ya no a Protocolos)', async () => {
    agenda.entries = 'none'
    state.subjects = [{ subjectId: 's2', studyId: 'e1', subjectCode: 'GZBO-002', studyName: 'Alfa' }]
    const html = await render()
    expect(html).toContain('Usá el buscador de abajo para dictar sobre cualquier paciente.')
    expect(html).toContain('Buscar otro paciente')
  })
})
