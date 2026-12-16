import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * La página del teléfono arma la guía en el servidor y se la entrega a la pantalla; si no se
 * puede, llega null y el micrófono funciona igual (nunca bloquea el dictado).
 */
const state = vi.hoisted(() => ({ guide: null as unknown }))

vi.mock('../../../../lib/phone-links/dictation-guide', () => ({ loadDictationGuide: async () => state.guide }))
vi.mock('../../../../components/phone-link/phone-link-screen', () => ({
  PhoneLinkScreen: (props: { token: string; guide: unknown }) => (
    <div data-token={props.token} data-guide={props.guide === null ? 'null' : JSON.stringify(props.guide)} />
  ),
}))

import PhoneLinkPage from '../page'

async function render(token: string): Promise<string> {
  return renderToStaticMarkup(await PhoneLinkPage({ params: Promise.resolve({ token }) }))
}

beforeEach(() => {
  state.guide = null
})

describe('página /m/[token]: la guía llega del servidor', () => {
  it('con guía, se la pasa entera a la pantalla junto al token', async () => {
    state.guide = { visitName: 'Visita 2', items: [{ id: 'TA', procedure: 'Tensión arterial', note: null }] }
    const html = await render('tok-abc')
    expect(html).toContain('data-token="tok-abc"')
    expect(html).toContain('Tensión arterial')
  })

  it('sin guía (falló o no aplica), null explícito: la pantalla avisa y el micrófono sigue', async () => {
    state.guide = null
    const html = await render('tok-abc')
    expect(html).toContain('data-guide="null"')
  })
})
