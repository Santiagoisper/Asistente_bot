import { describe, expect, it } from 'vitest'
import {
  AVISOS_QUE_EXIGEN_CONFIRMACION,
  aprobarConsulta,
  bloqueos,
  crearHuella,
  nuevaRevision,
  procesarConsulta,
  type Aviso,
  type Problema,
  type Tramo,
} from '../consulta'

const MEDICO = [1, 0, 0, 0]
const PACIENTE = [0, 0, 1, 0]
const parecidoAMedico = (c: number): number[] => [c, Math.sqrt(1 - c * c), 0, 0]
const tramo = (id: string, emb: number[], ms = 6000): Tramo => ({ id, inicioMs: 0, finMs: ms, texto: `texto de ${id}`, embedding: emb })
const FECHA = '2026-12-08T10:00:00.000Z'
const huellaSolida = crearHuella([tramo('e1', MEDICO, 12000)])

const soloMedico = (): Tramo[] => [tramo('a', parecidoAMedico(0.95)), tramo('b', parecidoAMedico(0.9))]

/** Tramos ya etiquetados (lo que `procesarConsulta` entrega): solo médico, sin voz de paciente. */
const etiquetados = (...roles: Array<'medico' | 'paciente'>) =>
  roles.map((rol, i) => ({ ...tramo(['a', 'b', 'c'][i]!, rol === 'medico' ? MEDICO : PACIENTE), rol, similitud: 0.9 }))

const problema: Problema = { codigo: 'frase_sin_cita', fraseId: 'f1', detalle: 'x' }

describe('bloqueos (única regla de aprobación)', () => {
  it('sin problemas ni avisos no bloquea nada', () => {
    expect(bloqueos({ problemas: [], avisos: [], confirmados: [] })).toEqual([])
  })

  it('un problema bloquea, y confirmar avisos no lo levanta', () => {
    const b = bloqueos({ problemas: [problema], avisos: ['sin_voz_de_paciente'], confirmados: ['sin_voz_de_paciente'] })
    expect(b).toEqual([{ tipo: 'problema', problema }])
  })

  it.each(AVISOS_QUE_EXIGEN_CONFIRMACION)('el aviso %s bloquea hasta que se confirma', (aviso) => {
    expect(bloqueos({ problemas: [], avisos: [aviso], confirmados: [] })).toEqual([{ tipo: 'aviso_sin_confirmar', aviso }])
    expect(bloqueos({ problemas: [], avisos: [aviso], confirmados: [aviso] })).toEqual([])
  })

  it('confirmar un aviso distinto no levanta el bloqueo', () => {
    const b = bloqueos({ problemas: [], avisos: ['sin_voz_de_paciente'], confirmados: ['huella_debil'] })
    expect(b).toEqual([{ tipo: 'aviso_sin_confirmar', aviso: 'sin_voz_de_paciente' }])
  })

  it('sin_tramos no agrega un bloqueo de confirmación: lo que impide aprobar es la nota vacía', () => {
    expect(AVISOS_QUE_EXIGEN_CONFIRMACION).not.toContain('sin_tramos' as Aviso)
    expect(bloqueos({ problemas: [], avisos: ['sin_tramos'], confirmados: [] })).toEqual([])
    const vacia: Problema = { codigo: 'nota_vacia', fraseId: '', detalle: 'x' }
    expect(bloqueos({ problemas: [vacia], avisos: ['sin_tramos'], confirmados: ['sin_tramos'] })).toEqual([{ tipo: 'problema', problema: vacia }])
  })

  it('lista primero los problemas y después los avisos', () => {
    const b = bloqueos({ problemas: [problema], avisos: ['huella_debil'], confirmados: [] })
    expect(b.map((x) => x.tipo)).toEqual(['problema', 'aviso_sin_confirmar'])
  })
})

describe('aprobarConsulta', () => {
  const revisionOk = () => nuevaRevision('borrador-automatico', FECHA, [{ id: 'f1', texto: 'Refiere dolor.', tramos: ['b'] }])

  it('con paciente y sin problemas aprueba, ligada al hash exacto, sin avisos confirmados', () => {
    const rev = revisionOk()
    const ap = aprobarConsulta(rev, etiquetados('medico', 'paciente'), [], [], 'dra-perez', FECHA)
    expect(ap.revision.hash).toBe(rev.hash)
    expect(ap.avisosConfirmados).toEqual([])
  })

  it('sin voz de paciente NO aprueba si no se confirmó el aviso, y el motivo es ese aviso', async () => {
    const r = await procesarConsulta({
      huella: huellaSolida,
      tramos: soloMedico(),
      redactor: () => [{ texto: 'Dato.', tramos: ['a'] }],
      autor: 'borrador-automatico',
      fecha: FECHA,
    })
    expect(r.avisos).toContain('sin_voz_de_paciente')
    expect(() => aprobarConsulta(r.revision, r.tramos, r.avisos, [], 'dra-perez', FECHA)).toThrow('aviso_sin_confirmar:sin_voz_de_paciente')
  })

  it('con el aviso confirmado aprueba y deja constancia de cuál se confirmó', () => {
    const rev = nuevaRevision('borrador-automatico', FECHA, [{ id: 'f1', texto: 'Dato.', tramos: ['a'] }])
    const tramos = etiquetados('medico', 'medico')
    const avisos: Aviso[] = ['sin_voz_de_paciente']
    expect(() => aprobarConsulta(rev, tramos, avisos, [], 'dra-perez', FECHA)).toThrow('aviso_sin_confirmar:sin_voz_de_paciente')
    const ap = aprobarConsulta(rev, tramos, avisos, ['sin_voz_de_paciente'], 'dra-perez', FECHA)
    expect(ap.avisosConfirmados).toEqual(['sin_voz_de_paciente'])
    expect(ap.investigador).toBe('dra-perez')
    expect(ap.revision.hash).toBe(rev.hash)
  })

  it('confirmar un aviso que no está presente no deja rastro', () => {
    const tramos = etiquetados('medico', 'paciente')
    const ap = aprobarConsulta(revisionOk(), tramos, [], ['huella_debil'], 'dra-perez', FECHA)
    expect(ap.avisosConfirmados).toEqual([])
  })

  it('con huella débil exige confirmación', () => {
    const rev = nuevaRevision('borrador-automatico', FECHA, [{ id: 'f1', texto: 'Dato.', tramos: ['b'] }])
    const tramos = etiquetados('medico', 'paciente')
    expect(() => aprobarConsulta(rev, tramos, ['huella_debil'], [], 'dra-perez', FECHA)).toThrow('aviso_sin_confirmar:huella_debil')
    expect(aprobarConsulta(rev, tramos, ['huella_debil'], ['huella_debil'], 'dra-perez', FECHA).avisosConfirmados).toEqual(['huella_debil'])
  })

  it('un problema en las frases impide aprobar aunque todos los avisos estén confirmados', async () => {
    const r = await procesarConsulta({
      huella: huellaSolida,
      tramos: soloMedico(),
      redactor: () => [{ texto: 'Dato sin cita.', tramos: [] }],
      autor: 'borrador-automatico',
      fecha: FECHA,
    })
    expect(() => aprobarConsulta(r.revision, r.tramos, r.avisos, ['sin_voz_de_paciente'], 'dra-perez', FECHA)).toThrow('frase_sin_cita')
  })

  it('recalcula desde la revisión recibida: una revisión editada con una cita inventada no pasa', () => {
    const tramos = etiquetados('medico', 'paciente')
    const editada = nuevaRevision('dra-perez', FECHA, [{ id: 'f1', texto: 'Refiere dolor.', tramos: ['zzz'] }], revisionOk())
    expect(() => aprobarConsulta(editada, tramos, [], [], 'dra-perez', FECHA)).toThrow('cita_inexistente')
  })
})
