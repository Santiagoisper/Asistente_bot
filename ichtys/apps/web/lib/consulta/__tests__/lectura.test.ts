import { nuevaRevision } from '@ichtys/clinical'
import { describe, expect, it, vi } from 'vitest'
import type { ConsultaStore } from '../guardado'
import { leerConsulta } from '../lectura'

/**
 * Leer una consulta guardada para la pantalla (PROTOTIPO). Se prueba contra un almacén en memoria:
 * lo que importa es qué sale hacia el navegador (nunca la huella), que se verifique la cadena y
 * que quede constancia de quién miró.
 */
const tramos = [
  { id: 'a', inicioMs: 0, finMs: 5000, texto: 'Buenos días', rol: 'medico' as const },
  { id: 'b', inicioMs: 6000, finMs: 9000, texto: 'Me duele la cabeza', rol: 'paciente' as const },
  { id: 'c', inicioMs: 9500, finMs: 9900, texto: 'ruido', rol: 'incierto' as const },
]
const scope = { orgId: 'org', studyId: 'est', subjectId: 'suj' }
const r1 = nuevaRevision('user_a', '2026-12-09T10:00:00.000Z', [{ id: 'f1', texto: 'Cefalea.', tramos: ['b'] }])
const r2 = nuevaRevision('user_a', '2026-12-09T10:05:00.000Z', [{ id: 'f1', texto: 'Cefalea desde ayer.', tramos: ['b'] }], r1)

function store(extra: Partial<ConsultaStore> = {}) {
  const audit = vi.fn(async () => undefined)
  const s = {
    findConsulta: async () => ({ id: 'c1', createdBy: 'user_a', tramos, avisos: ['huella_debil' as const] }),
    revisiones: async () => [r1, r2],
    hasAprobacion: async () => false,
    audit,
    ...extra,
  } as unknown as ConsultaStore
  return { s, audit }
}

describe('leerConsulta', () => {
  it('devuelve la última revisión, su hash para citarla, y deja constancia sin texto clínico', async () => {
    const { s, audit } = store()
    const res = await leerConsulta(s, { ...scope, consultaId: 'c1', actorId: 'user_a' })
    expect(res).toMatchObject({ status: 'ok', baseHash: r2.hash, numero: 2, aprobada: false, esAutor: true })
    if (res.status !== 'ok') throw new Error('esperaba ok')
    expect(res.vista.frases[0]?.texto).toBe('Cefalea desde ayer.')
    expect(res.vista.resumen).toEqual({ medico: 1, paciente: 1, incierto: 1 })
    expect(audit).toHaveBeenCalledTimes(1)
    const entrada = (audit.mock.calls[0] as unknown as [Record<string, unknown>])[0]
    expect(entrada).toMatchObject({ action: 'consulta.view', userId: 'user_a', resourceId: 'c1' })
    expect(JSON.stringify(entrada)).not.toContain('Cefalea')
  })

  it('la vista no lleva campos que el navegador no decidió (huella, similitud)', async () => {
    const conHuella = tramos.map((t) => ({ ...t, embedding: [0.1, 0.2], similitud: 0.9 }))
    const { s } = store({ findConsulta: async () => ({ id: 'c1', createdBy: 'user_a', tramos: conHuella, avisos: [] }) } as Partial<ConsultaStore>)
    const res = await leerConsulta(s, { ...scope, consultaId: 'c1', actorId: 'user_a' })
    expect(JSON.stringify(res)).not.toMatch(/embedding|similitud/)
  })

  it('quien no creó la consulta la ve, pero esAutor es falso', async () => {
    const { s } = store()
    const res = await leerConsulta(s, { ...scope, consultaId: 'c1', actorId: 'user_colega' })
    expect(res).toMatchObject({ status: 'ok', esAutor: false })
  })

  it('una consulta aprobada se marca como aprobada', async () => {
    const { s } = store({ hasAprobacion: async () => true })
    expect(await leerConsulta(s, { ...scope, consultaId: 'c1', actorId: 'user_a' })).toMatchObject({ aprobada: true })
  })

  it('no_encontrada: no deja constancia de nada', async () => {
    const { s, audit } = store({ findConsulta: async () => null })
    expect(await leerConsulta(s, { ...scope, consultaId: 'x', actorId: 'user_a' })).toEqual({ status: 'not_found' })
    expect(audit).not.toHaveBeenCalled()
  })

  it('una cadena adulterada es corrupta y no se muestra ni se registra como vista', async () => {
    const adulterada = { ...r2, frases: [{ id: 'f1', texto: 'otra cosa', tramos: ['b'] }] }
    const { s, audit } = store({ revisiones: async () => [r1, adulterada] })
    expect(await leerConsulta(s, { ...scope, consultaId: 'c1', actorId: 'user_a' })).toEqual({ status: 'corrupt' })
    expect(audit).not.toHaveBeenCalled()
  })

  it('sin ninguna revisión es corrupta', async () => {
    const { s } = store({ revisiones: async () => [] })
    expect(await leerConsulta(s, { ...scope, consultaId: 'c1', actorId: 'user_a' })).toEqual({ status: 'corrupt' })
  })
})
