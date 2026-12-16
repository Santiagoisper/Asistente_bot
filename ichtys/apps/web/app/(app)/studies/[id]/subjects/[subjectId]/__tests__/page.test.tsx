import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

/**
 * La ficha del sujeto se dibuja en el navegador, y el navegador no sabe en qué zona trabaja el
 * centro: la página del servidor la carga de la organización y se la pasa al componente.
 */
const state = vi.hoisted(() => ({ orgId: 'org-buenos-aires' }))

vi.mock('@ichtys/auth', () => {
  class AccessError extends Error {
    status: number
    constructor(message: string, status: number) {
      super(message)
      this.status = status
    }
  }
  return { AccessError, validateSubjectAccess: async () => ({ orgId: state.orgId }) }
})
vi.mock('../../../../../../../components/subjects/subject-evolution-client', () => ({
  default: (props: { studyId: string; subjectId: string; timeZone?: string }) => (
    <div data-study={props.studyId} data-subject={props.subjectId} data-time-zone={props.timeZone ?? 'sin zona'} />
  ),
}))
vi.mock('../../../../../../../lib/os/org-settings', () => ({
  loadOrgTimeZone: async (orgId: string) => (orgId === 'org-bogota' ? 'America/Bogota' : 'America/Argentina/Buenos_Aires'),
}))

import SubjectDetailPage from '../page'

async function render(orgId: string): Promise<string> {
  state.orgId = orgId
  return renderToStaticMarkup(await SubjectDetailPage({ params: Promise.resolve({ id: 'estudio-inventado', subjectId: 'sujeto-inventado' }) }))
}

describe('ficha del sujeto: la zona con la que se muestra la hora de una evolución', () => {
  it('le pasa al componente la zona de la organización', async () => {
    expect(await render('org-bogota')).toContain('data-time-zone="America/Bogota"')
    expect(await render('org-buenos-aires')).toContain('data-time-zone="America/Argentina/Buenos_Aires"')
  })
})

describe('ficha del sujeto: la tarjeta de Presencialidad (D26)', () => {
  it('la ficha la monta después de las consultas, con título visible (arranca cargando en el navegador)', async () => {
    const markup = await render('org-buenos-aires')
    expect(markup).toContain('id="presencialidad-titulo"')
    expect(markup).toContain('Presencialidad')
    // Va al final: no interrumpe el flujo de evoluciones, datos, visitas y consultas.
    const posConsultas = markup.indexOf('consultas-titulo')
    const posPresencialidad = markup.indexOf('presencialidad-titulo')
    expect(posConsultas).toBeGreaterThan(-1)
    expect(posPresencialidad).toBeGreaterThan(posConsultas)
  })
})
