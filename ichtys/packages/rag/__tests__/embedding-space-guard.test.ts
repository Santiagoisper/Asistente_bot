import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@ichtys/db', () => ({ auditLogs: {}, chunks: {}, db: {} }))
vi.mock('drizzle-orm', () => ({ and: vi.fn(), desc: vi.fn(), eq: vi.fn(), isNotNull: vi.fn() }))

import {
  assertEmbeddingSpaceMatches,
  EmbeddingSpaceMismatchError,
  evaluateEmbeddingSpace,
  resolveFingerprintGuardMode,
} from '../embedding-space-guard'

const ACTUAL = 'selfhosted:e5:https://v.example/v1'
const VIEJA = 'openai:text-embedding-3-small:default'

function guard(env: Record<string, string>, stored: Array<string | null>) {
  const warn = vi.fn()
  const loadStored = vi.fn().mockResolvedValue(stored)
  const run = () =>
    assertEmbeddingSpaceMatches('org', 'study', { env, currentFingerprint: () => ACTUAL, loadStored, warn })
  return { run, warn, loadStored }
}

afterEach(() => vi.restoreAllMocks())

describe('modo de la guarda', () => {
  it.each([
    ['sin nada: aviso, no bloqueo', {}, 'warn'],
    ['política propia: bloquea', { SENSITIVE_DATA_POLICY: 'self-hosted-only' }, 'enforce'],
    ['apagada a mano', { EMBEDDING_FINGERPRINT_GUARD: 'off' }, 'off'],
    ['aviso a mano aun con política propia', { SENSITIVE_DATA_POLICY: 'self-hosted-only', EMBEDDING_FINGERPRINT_GUARD: 'warn' }, 'warn'],
    ['bloqueo a mano', { EMBEDDING_FINGERPRINT_GUARD: ' ENFORCE ' }, 'enforce'],
    ['valor desconocido: el más estricto', { EMBEDDING_FINGERPRINT_GUARD: 'quizas' }, 'enforce'],
  ])('%s', (_c, env, esperado) => {
    expect(resolveFingerprintGuardMode(env)).toBe(esperado)
  })
})

describe('evaluación de huellas', () => {
  it('todas iguales: sin desvío', () => {
    expect(evaluateEmbeddingSpace(ACTUAL, [ACTUAL, ACTUAL])).toEqual({ mismatched: [], unknown: 0 })
  })
  it('distintas se listan sin repetir; las ausentes se cuentan aparte', () => {
    expect(evaluateEmbeddingSpace(ACTUAL, [VIEJA, ACTUAL, VIEJA, null])).toEqual({ mismatched: [VIEJA], unknown: 1 })
  })
  it('sin vectores no hay nada que comparar', () => {
    expect(evaluateEmbeddingSpace(ACTUAL, [])).toEqual({ mismatched: [], unknown: 0 })
  })
})

describe('assertEmbeddingSpaceMatches', () => {
  it('enforce + huella vieja: rechaza con las huellas y avisa', async () => {
    const g = guard({ EMBEDDING_FINGERPRINT_GUARD: 'enforce' }, [VIEJA, ACTUAL])
    const err = await g.run().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(EmbeddingSpaceMismatchError)
    expect((err as EmbeddingSpaceMismatchError).verdict.mismatched).toEqual([VIEJA])
    expect(g.warn).toHaveBeenCalledOnce()
  })

  it('warn + huella vieja: avisa y deja pasar', async () => {
    const g = guard({}, [VIEJA])
    await expect(g.run()).resolves.toBeUndefined()
    expect(g.warn).toHaveBeenCalledOnce()
    expect(g.warn.mock.calls[0]![1]).toMatchObject({ code: 'embedding_space_mismatch', mode: 'warn', indexedWith: [VIEJA] })
  })

  it('el aviso no lleva ids del estudio ni de la organización', async () => {
    const g = guard({}, [VIEJA])
    await g.run()
    const texto = JSON.stringify(g.warn.mock.calls)
    expect(texto).not.toContain('study')
    expect(texto).not.toContain('"org"')
  })

  it('enforce + todo igual: pasa en silencio', async () => {
    const g = guard({ EMBEDDING_FINGERPRINT_GUARD: 'enforce' }, [ACTUAL])
    await expect(g.run()).resolves.toBeUndefined()
    expect(g.warn).not.toHaveBeenCalled()
  })

  it('enforce + documentos sin huella registrada: no bloquea (no se puede afirmar)', async () => {
    const g = guard({ EMBEDDING_FINGERPRINT_GUARD: 'enforce' }, [null, null])
    await expect(g.run()).resolves.toBeUndefined()
  })

  it('off: ni siquiera lee la base', async () => {
    const g = guard({ EMBEDDING_FINGERPRINT_GUARD: 'off' }, [VIEJA])
    await expect(g.run()).resolves.toBeUndefined()
    expect(g.loadStored).not.toHaveBeenCalled()
  })

  it('error al leer: en warn no rompe la búsqueda', async () => {
    const warn = vi.fn()
    await expect(
      assertEmbeddingSpaceMatches('o', 's', { env: {}, currentFingerprint: () => ACTUAL, loadStored: vi.fn().mockRejectedValue(new Error('db')), warn }),
    ).resolves.toBeUndefined()
    expect(warn.mock.calls[0]![1]).toMatchObject({ code: 'embedding_space_check_failed' })
  })

  it('error al leer: en enforce no se puede verificar y se rechaza', async () => {
    await expect(
      assertEmbeddingSpaceMatches('o', 's', { env: { EMBEDDING_FINGERPRINT_GUARD: 'enforce' }, currentFingerprint: () => ACTUAL, loadStored: vi.fn().mockRejectedValue(new Error('db')) }),
    ).rejects.toThrow('db')
  })
})
