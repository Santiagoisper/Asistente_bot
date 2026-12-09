import { describe, expect, it, vi } from 'vitest'
import {
  aprobarConsulta,
  crearHuella,
  nuevaRevision,
  problemasDeAprobacion,
  procesarConsulta,
  verificarCadena,
  type FraseBorrador,
  type Redactor,
  type Tramo,
} from '../consulta'

// Voces simuladas: vectores de 4 dimensiones, sin audio ni datos reales.
const MEDICO = [1, 0, 0, 0]
const PACIENTE = [0, 0, 1, 0]
const parecidoAMedico = (c: number): number[] => [c, Math.sqrt(1 - c * c), 0, 0]

const tramo = (id: string, emb: number[], ms = 6000, texto = `texto de ${id}`): Tramo => ({
  id,
  inicioMs: 0,
  finMs: ms,
  texto,
  embedding: emb,
})
const huellaSolida = crearHuella([tramo('e1', MEDICO, 12000)])
const huellaCorta = crearHuella([tramo('e1', MEDICO, 3000)])
const FECHA = '2026-12-08T10:00:00.000Z'

/** Consulta de dos voces: a, c, e son del médico; b, d son del paciente. */
const consulta = (): Tramo[] => [
  tramo('a', parecidoAMedico(0.95)),
  tramo('b', PACIENTE),
  tramo('c', parecidoAMedico(0.85)),
  tramo('d', [0, 0.1, 1, 0]),
  tramo('e', parecidoAMedico(0.9)),
]

const redactorQue = (frases: FraseBorrador[]): Redactor => vi.fn(() => frases)
const entrada = (redactor: Redactor, extra: Partial<Parameters<typeof procesarConsulta>[0]> = {}) => ({
  huella: huellaSolida,
  tramos: consulta(),
  redactor,
  autor: 'borrador-automatico',
  fecha: FECHA,
  ...extra,
})

describe('procesarConsulta (entrada única)', () => {
  it('de punta a punta: etiqueta, redacta con citas y deja una nota lista para revisar', async () => {
    const r = await procesarConsulta(
      entrada(
        redactorQue([
          { texto: 'Refiere dolor de cabeza desde hace dos días.', tramos: ['b'] },
          { texto: 'Refiere que no mejora con analgésicos.', tramos: ['d'] },
        ]),
      ),
    )
    expect(r.tramos.map((t) => t.rol)).toEqual(['medico', 'paciente', 'medico', 'paciente', 'medico'])
    expect(r.resumen).toEqual({ medico: 3, paciente: 2, incierto: 0 })
    expect(r.revision.numero).toBe(1)
    expect(r.revision.autor).toBe('borrador-automatico')
    expect(r.revision.fecha).toBe(FECHA)
    expect(r.revision.frases.map((f) => f.id)).toEqual(['f1', 'f2'])
    expect(verificarCadena([r.revision])).toBe(true)
    expect(r.problemas).toEqual([])
    expect(r.avisos).toEqual([])
    expect(r.aprobable).toBe(true)
    expect(aprobarConsulta(r.revision, r.tramos, r.avisos, r.avisos, 'dra.perez', FECHA).investigador).toBe('dra.perez')
  })

  it('el redactor recibe una sola vez los tramos con su rol y SIN el vector de voz', async () => {
    const redactor = vi.fn(() => [{ texto: 'x', tramos: ['b'] }])
    await procesarConsulta(entrada(redactor))
    expect(redactor).toHaveBeenCalledTimes(1)
    const recibidos = (redactor.mock.calls[0] as unknown as [Record<string, unknown>[]])[0]
    expect(recibidos.map((t) => t.rol)).toEqual(['medico', 'paciente', 'medico', 'paciente', 'medico'])
    for (const t of recibidos) {
      expect(Object.keys(t).sort()).toEqual(['finMs', 'id', 'inicioMs', 'rol', 'texto'])
    }
  })

  it('una cita a un tramo que no existe bloquea la aprobación por esa causa', async () => {
    const r = await procesarConsulta(entrada(redactorQue([{ texto: 'Inventada.', tramos: ['zzz'] }])))
    expect(r.problemas.map((p) => [p.codigo, p.fraseId])).toEqual([['cita_inexistente', 'f1']])
    expect(r.aprobable).toBe(false)
    expect(() => aprobarConsulta(r.revision, r.tramos, r.avisos, r.avisos, 'dra.perez', FECHA)).toThrow(/cita_inexistente/)
  })

  it('una frase sin cita bloquea la aprobación por esa causa', async () => {
    const r = await procesarConsulta(entrada(redactorQue([{ texto: 'Sin respaldo.', tramos: [] }])))
    expect(r.problemas.map((p) => p.codigo)).toEqual(['frase_sin_cita'])
    expect(r.aprobable).toBe(false)
  })

  it('una frase apoyada en un tramo demasiado corto queda bloqueada como voz incierta', async () => {
    const tramos = [...consulta(), tramo('corto', PACIENTE, 800)]
    const r = await procesarConsulta(
      entrada(redactorQue([{ texto: 'Dicho en un instante.', tramos: ['corto'] }]), { tramos }),
    )
    expect(r.resumen.incierto).toBe(1)
    expect(r.problemas.map((p) => [p.codigo, p.fraseId])).toEqual([['tramo_incierto', 'f1']])
    expect(r.aprobable).toBe(false)
  })

  it('con huella débil avisa y ninguna voz se afirma como médico', async () => {
    const r = await procesarConsulta(entrada(redactorQue([{ texto: 'x', tramos: ['b'] }]), { huella: huellaCorta }))
    expect(r.avisos).toContain('huella_debil')
    expect(r.tramos.every((t) => t.rol !== 'medico')).toBe(true)
  })

  it('con huella sólida no avisa de huella débil', async () => {
    const r = await procesarConsulta(entrada(redactorQue([{ texto: 'x', tramos: ['b'] }])))
    expect(r.avisos).not.toContain('huella_debil')
  })

  it('sin voz de paciente avisa, y con paciente no avisa', async () => {
    const soloMedico = [tramo('a', parecidoAMedico(0.95)), tramo('b', parecidoAMedico(0.9))]
    const sin = await procesarConsulta(entrada(redactorQue([{ texto: 'x', tramos: ['a'] }]), { tramos: soloMedico }))
    expect(sin.avisos).toContain('sin_voz_de_paciente')
    const con = await procesarConsulta(entrada(redactorQue([{ texto: 'x', tramos: ['b'] }])))
    expect(con.avisos).not.toContain('sin_voz_de_paciente')
  })

  it('una consulta vacía no llama al redactor, avisa y no se puede aprobar', async () => {
    const redactor = vi.fn(() => [{ texto: 'x', tramos: [] }])
    const r = await procesarConsulta(entrada(redactor, { tramos: [] }))
    expect(redactor).not.toHaveBeenCalled()
    expect(r.avisos).toEqual(['sin_tramos'])
    expect(r.problemas.map((p) => p.codigo)).toEqual(['nota_vacia'])
    expect(r.aprobable).toBe(false)
  })

  it('un redactor que no devuelve frases deja una nota vacía que no se aprueba', async () => {
    const r = await procesarConsulta(entrada(redactorQue([])))
    expect(r.problemas.map((p) => p.codigo)).toEqual(['nota_vacia'])
    expect(() => aprobarConsulta(r.revision, r.tramos, r.avisos, r.avisos, 'dra.perez', FECHA)).toThrow(/nota_vacia/)
  })

  it('rechaza tramos con el mismo id, porque la cita quedaría ambigua', async () => {
    const tramos = [tramo('a', MEDICO), tramo('b', PACIENTE), tramo('a', PACIENTE)]
    await expect(procesarConsulta(entrada(redactorQue([]), { tramos }))).rejects.toThrow(
      'Hay tramos con el mismo id: a',
    )
  })

  it('si el redactor falla, el error sale tal cual y no se inventa una nota', async () => {
    const roto: Redactor = () => Promise.reject(new Error('el modelo no respondió'))
    await expect(procesarConsulta(entrada(roto))).rejects.toThrow('el modelo no respondió')
  })

  it('el borrador queda copiado: cambiarlo después no altera la revisión ya firmada por hash', async () => {
    const citas = ['b']
    const r = await procesarConsulta(entrada(redactorQue([{ texto: 'x', tramos: citas }])))
    citas.push('zzz')
    expect(r.revision.frases[0]!.tramos).toEqual(['b'])
    expect(verificarCadena([r.revision])).toBe(true)
  })
})

describe('trazabilidad: nota vacía', () => {
  it('una revisión sin frases no es aprobable', () => {
    const vacia = nuevaRevision('autor', FECHA, [])
    expect(problemasDeAprobacion(vacia, []).map((p) => p.codigo)).toEqual(['nota_vacia'])
  })
})
