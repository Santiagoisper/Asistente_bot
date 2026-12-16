/**
 * @vitest-environment happy-dom
 */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { PickSubjectPanel, type PickSubjectItem } from '../pick-subject-panel'

/**
 * Buscador de pacientes de /dictado: filtra por código o protocolo en el navegador y cada resultado
 * es el link a la ficha donde vive el dictado. Sin coincidencias se dice eso (con salida), nunca
 * una lista vacía muda.
 */

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const subjects: PickSubjectItem[] = [
  { subjectId: 's1', studyId: 'e1', subjectCode: 'GZBO-001', studyName: 'Alfa' },
  { subjectId: 's2', studyId: 'e1', subjectCode: 'GZBO-002', studyName: 'Alfa' },
  { subjectId: 's3', studyId: 'e2', subjectCode: 'GZBO-003', studyName: 'Beta' },
]

const links = () => [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'))
const searchInput = () => container.querySelector('input[type="search"]') as HTMLInputElement

function type(value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
  act(() => {
    setter.call(searchInput(), value)
    searchInput().dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function clickButton(text: string) {
  const button = [...container.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === text)
  expect(button, `botón «${text}»`).toBeDefined()
  act(() => button!.click())
}

describe('PickSubjectPanel', () => {
  it('muestra todos los pacientes y cada uno linkea a su ficha', () => {
    act(() => root.render(<PickSubjectPanel subjects={subjects} />))
    expect(links()).toEqual(['/studies/e1/subjects/s1', '/studies/e1/subjects/s2', '/studies/e2/subjects/s3'])
  })

  it('filtra por código a medida que se escribe', () => {
    act(() => root.render(<PickSubjectPanel subjects={subjects} />))
    type('gzbo-002')
    expect(links()).toEqual(['/studies/e1/subjects/s2'])
  })

  it('el chip de protocolo filtra y se desactiva volviendo a tocarlo', () => {
    act(() => root.render(<PickSubjectPanel subjects={subjects} />))
    clickButton('Beta')
    expect(links()).toEqual(['/studies/e2/subjects/s3'])
    clickButton('Beta')
    expect(links()).toHaveLength(3)
  })

  it('sin coincidencias lo dice y el botón limpia la búsqueda', () => {
    act(() => root.render(<PickSubjectPanel subjects={subjects} />))
    type('nada')
    expect(container.textContent).toContain('Ningún paciente coincide con la búsqueda.')
    expect(links()).toEqual([])
    clickButton('Limpiar búsqueda')
    expect(links()).toHaveLength(3)
  })

  it('con un solo protocolo no ofrece chips (no hay nada que filtrar)', () => {
    act(() => root.render(<PickSubjectPanel subjects={[subjects[0]!, subjects[1]!]} />))
    expect([...container.querySelectorAll('button')].map((b) => b.textContent)).not.toContain('Alfa')
  })

  it('los chips y «Limpiar búsqueda» tienen área tocable de 44 px', () => {
    // Rechazo del Reviewer en 7a70ce6: 32 px duele al tacto. El chip sigue midiendo 32 a la vista:
    // el ::before lo estira a 44 sin engordar la píldora; Limpiar pasa a min-h-11 directo.
    act(() => root.render(<PickSubjectPanel subjects={subjects} />))
    const chip = [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Beta')
    expect(chip?.className).toContain('before:-inset-y-1.5')

    type('nada')
    const limpiar = [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Limpiar búsqueda')
    expect(limpiar?.className).toContain('min-h-11')
  })
})
