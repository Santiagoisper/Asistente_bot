/**
 * @vitest-environment happy-dom
 */
import type { Aviso, Frase } from '@ichtys/clinical'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VistaConsulta } from '../../../lib/consulta/vista'
import { RevisionConsulta } from '../revision-consulta'

// React exige este aviso para saber que estamos en un entorno de pruebas con act().
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const tramos: VistaConsulta['tramos'] = [
  { id: 'a', inicioMs: 0, finMs: 5000, texto: 'Buenos días, ¿cómo se siente?', rol: 'medico' },
  { id: 'b', inicioMs: 61_000, finMs: 66_000, texto: 'Me duele la cabeza desde ayer.', rol: 'paciente' },
  { id: 'c', inicioMs: 70_000, finMs: 75_000, texto: 'Ruido de fondo', rol: 'incierto' },
]
const vista = (extra: Partial<VistaConsulta> = {}): VistaConsulta => ({
  tramos,
  frases: [{ id: 'f1', texto: 'Refiere cefalea desde ayer.', tramos: ['b'] }],
  avisos: [],
  resumen: { medico: 1, paciente: 1, incierto: 1 },
  ...extra,
})

describe('RevisionConsulta — pantalla de revisión', () => {
  let container: HTMLDivElement
  let root: Root
  const onGuardar = vi.fn<(f: Frase[]) => void>()
  const onAprobar = vi.fn<(c: Aviso[]) => void>()

  const render = async (v: VistaConsulta) => {
    await act(async () => {
      root.render(<RevisionConsulta vista={v} onGuardar={onGuardar} onAprobar={onAprobar} />)
    })
  }
  const boton = (texto: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(texto)) as HTMLButtonElement
  const click = async (el: Element) => {
    await act(async () => {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
  }
  const escribir = async (el: HTMLTextAreaElement, valor: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, valor)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  const texto = () => container.textContent ?? ''

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    onGuardar.mockReset()
    onAprobar.mockReset()
  })
  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('sin problemas ni avisos deja aprobar, y aprueba sin avisos confirmados', async () => {
    await render(vista())
    expect(boton('Aprobar nota').disabled).toBe(false)
    expect(texto()).not.toContain('Todavía no se puede aprobar')
    await click(boton('Aprobar nota'))
    expect(onAprobar).toHaveBeenCalledWith([])
    expect(texto()).toContain('Nota aprobada.')
  })

  it('una frase sin cita bloquea y se explica en simple', async () => {
    await render(vista({ frases: [{ id: 'f1', texto: 'Sin respaldo.', tramos: [] }] }))
    expect(boton('Aprobar nota').disabled).toBe(true)
    expect(texto()).toContain('Hay una frase que no cita ningún audio.')
  })

  it('una cita a un tramo que no existe se muestra como tal y bloquea', async () => {
    await render(vista({ frases: [{ id: 'f1', texto: 'x', tramos: ['zzz'] }] }))
    expect(texto()).toContain('tramo que no existe')
    expect(boton('Aprobar nota').disabled).toBe(true)
  })

  it('una cita a un tramo sin hablante confirmado bloquea', async () => {
    await render(vista({ frases: [{ id: 'f1', texto: 'x', tramos: ['c'] }] }))
    expect(texto()).toContain('no se pudo confirmar quién hablaba')
    expect(boton('Aprobar nota').disabled).toBe(true)
  })

  it('una nota sin frases se muestra como problema general', async () => {
    await render(vista({ frases: [] }))
    expect(texto()).toContain('La nota no tiene ninguna frase.')
    expect(boton('Aprobar nota').disabled).toBe(true)
  })

  it('sin voz de paciente: bloquea hasta confirmar el aviso y deja constancia al aprobar', async () => {
    await render(vista({ avisos: ['sin_voz_de_paciente'], resumen: { medico: 2, paciente: 0, incierto: 0 }, frases: [{ id: 'f1', texto: 'x', tramos: ['a'] }] }))
    expect(texto()).toContain('No se detectó la voz del paciente')
    expect(boton('Aprobar nota').disabled).toBe(true)
    expect(texto()).toContain('Falta confirmar el aviso')
    await click(container.querySelector('input[type="checkbox"]')!)
    expect(boton('Aprobar nota').disabled).toBe(false)
    await click(boton('Aprobar nota'))
    expect(onAprobar).toHaveBeenCalledWith(['sin_voz_de_paciente'])
  })

  it('huella débil también exige confirmación; sin_tramos se muestra pero no se puede confirmar', async () => {
    await render(vista({ avisos: ['huella_debil', 'sin_tramos'], frases: [] }))
    expect(texto()).toContain('La huella de voz del médico es débil')
    expect(texto()).toContain('No hay audio para armar la nota')
    expect(container.querySelectorAll('input[type="checkbox"]').length).toBe(1)
    await click(container.querySelector('input[type="checkbox"]')!)
    // La nota vacía sigue bloqueando aunque se confirme todo lo confirmable.
    expect(boton('Aprobar nota').disabled).toBe(true)
  })

  it('editar una frase bloquea la aprobación hasta guardar, y guardar manda el texto nuevo', async () => {
    await render(vista())
    const campo = container.querySelector('textarea')!
    await escribir(campo, 'Refiere cefalea intensa desde ayer.')
    expect(boton('Aprobar nota').disabled).toBe(true)
    expect(texto()).toContain('Hay cambios sin guardar')
    await click(boton('Guardar cambios'))
    expect(onGuardar).toHaveBeenCalledWith([{ id: 'f1', texto: 'Refiere cefalea intensa desde ayer.', tramos: ['b'] }])
    expect(boton('Aprobar nota').disabled).toBe(false)
  })

  it('si guardar falla, conserva lo escrito y no deja aprobar', async () => {
    onGuardar.mockRejectedValueOnce(new Error('caída'))
    await render(vista())
    const campo = container.querySelector('textarea')!
    await escribir(campo, 'Texto nuevo')
    await click(boton('Guardar cambios'))
    expect(texto()).toContain('No se pudo guardar')
    expect(container.querySelector('textarea')!.value).toBe('Texto nuevo')
    expect(boton('Aprobar nota').disabled).toBe(true)
  })

  it('al elegir una frase se resaltan solo los tramos que cita', async () => {
    await render(vista())
    await click([...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Paciente'))!)
    const citado = (id: string) => container.querySelector(`[data-tramo="${id}"]`)!.getAttribute('data-citado')
    expect(citado('b')).toBe('si')
    expect(citado('a')).toBe('no')
    expect(citado('c')).toBe('no')
  })

  it('muestra el recuento de voces y no expone nada de la huella', async () => {
    await render(vista())
    expect(texto()).toContain('1 del médico, 1 del paciente, 1 sin confirmar')
    expect(texto()).toContain('no puede comprobar que la frase diga lo mismo')
  })
})
