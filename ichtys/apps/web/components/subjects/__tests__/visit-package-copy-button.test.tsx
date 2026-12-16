/**
 * @vitest-environment happy-dom
 */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VisitPackageCopyButton } from '../visit-package-copy-button'

/**
 * «Copiar paquete de visita» (nivel A): el texto lo arma el servidor y este
 * componente solo lo pide y lo pasa al portapapeles. Estados en lenguaje
 * simple, y sin evolución guardada el botón queda deshabilitado con el motivo
 * a la vista — nunca un clic que no puede cumplir nada.
 */
let container: HTMLDivElement
let root: Root
let writeText: ReturnType<typeof vi.fn>

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  writeText = vi.fn()
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

type Props = React.ComponentProps<typeof VisitPackageCopyButton>
function show(overrides: Partial<Props> = {}) {
  const props: Props = { studyId: 'study-1', subjectId: 'subject-1', hasSavedEvolution: true, ...overrides }
  act(() => root.render(<VisitPackageCopyButton {...props} />))
  return container.querySelector('button') as HTMLButtonElement
}

const click = (button: HTMLButtonElement) => act(() => button.click())

async function flush(button: HTMLButtonElement) {
  // Un clic dispara fetch y clipboard: ambas promesas se esperan acá.
  await click(button)
  await act(async () => {})
}

const okResponse = (text: string) => Promise.resolve(new Response(JSON.stringify({ text }), { status: 200 }))

describe('con una evolución guardada', () => {
  it('pide el paquete al servidor y copia EXACTAMENTE el texto que llegó', async () => {
    const fetch = vi.fn().mockResolvedValue(okResponse('Copia de trabajo — …'))
    vi.stubGlobal('fetch', fetch)
    const button = show()

    await flush(button)

    expect(fetch).toHaveBeenCalledWith('/api/studies/study-1/subjects/subject-1/visit-package')
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText).toHaveBeenCalledWith('Copia de trabajo — …')
  })

  it('copiado: el botón lo dice y queda el aviso de pegarlo en la historia clínica del centro', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse('texto')))
    const button = show()

    await flush(button)

    expect(button.textContent).toBe('Copiado ✓')
    const status = container.querySelector('[role="status"]')
    expect(status?.textContent).toContain('Ya está en el portapapeles')
  })
})

describe('cuando algo falla', () => {
  it('la ruta no responde bien: mensaje simple en español, sin copiar nada', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"error":"no_saved_evolution"}', { status: 404 })))
    const button = show()

    await flush(button)

    expect(writeText).not.toHaveBeenCalled()
    const alert = container.querySelector('[role="alert"]')
    expect(alert?.textContent).toContain('No se pudo copiar el paquete')
  })

  it('el portapapeles rechaza (permiso o contexto no seguro): mismo mensaje simple', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse('texto')))
    writeText.mockRejectedValue(new Error('denied'))
    const button = show()

    await flush(button)

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('No se pudo copiar el paquete')
  })

  it('respuesta sin texto: no se copia un vacío', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse('')))
    const button = show()

    await flush(button)

    expect(writeText).not.toHaveBeenCalled()
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('No se pudo copiar el paquete')
  })
})

describe('sin evolución guardada', () => {
  it('el botón queda deshabilitado y el motivo queda a la vista; no se pide nada', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const button = show({ hasSavedEvolution: false })

    expect(button.disabled).toBe(true)
    expect(container.textContent).toContain('Guardá una evolución para armar el paquete de visita.')

    await flush(button)
    expect(fetch).not.toHaveBeenCalled()
    expect(writeText).not.toHaveBeenCalled()
  })
})
