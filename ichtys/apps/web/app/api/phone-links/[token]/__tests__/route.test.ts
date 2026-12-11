import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resetPhoneLinksFixture, fx, makePhoneLinksDbMock } from '../../../../../lib/phone-links/__tests__/phone-links-db-fixture'
import { consentTextSha256, resolveConsentText } from '../../../../../lib/phone-links/consent-text'
import { generatePhoneLinkToken, hashPhoneLinkToken } from '../../../../../lib/phone-links/tokens'

/**
 * GET público del enlace (el teléfono abre el QR): qué puede ver (propósito,
 * vencimiento y, en constancias, el texto) y con qué causa exacta se rechaza
 * cada estado muerto. El vencimiento perezoso se marca en el primer toque, con
 * su registro en la misma transacción.
 */
const mocks = vi.hoisted(() => ({ limit: vi.fn() }))

vi.mock('@ichtys/db', async (importOriginal) => makePhoneLinksDbMock(await importOriginal<typeof import('@ichtys/db')>()))
vi.mock('../../../../../lib/phone-links/rate-limit', () => ({ phoneLinkRateLimit: mocks.limit }))

import { GET } from '../route'

const ORG = '33333333-3333-4333-8333-333333333333'
const STUDY = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '22222222-2222-4222-8222-222222222222'
const VENCIDO = new Date('2026-12-11T14:00:00.000Z')
const VIVO = new Date('2026-12-11T16:00:00.000Z')

/** Semilla de un enlace; el reloj de las pruebas corre en las 15:00. */
function sembrar(overrides: Record<string, unknown>) {
  const token = generatePhoneLinkToken()
  const row = {
    id: 'link-1',
    organizationId: ORG,
    studyId: STUDY,
    subjectId: SUBJECT,
    purpose: 'mic',
    tokenHash: hashPhoneLinkToken(token),
    status: 'pending',
    consentTextSha256: null,
    consentVersion: null,
    createdBy: 'user_medica',
    createdAt: new Date('2026-12-11T14:59:00.000Z'),
    expiresAt: VIVO,
    usedAt: null,
    ...overrides,
  }
  fx.phoneLinkRows.push(row)
  return { token, row }
}

const pedido = (token: string) => GET(new Request('http://test/x'), { params: Promise.resolve({ token }) })

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-11T15:00:00.000Z'))
  resetPhoneLinksFixture()
  mocks.limit.mockReset().mockResolvedValue(null)
})

describe('antes de tocar la base', () => {
  it('un token que no tiene la forma de uno es como uno desconocido: 404', async () => {
    const res = await pedido('no-es-un-token')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'link_not_found' })
    expect(fx.transactions).toBe(0)
  })

  it('si el límite de tasa responde, esa respuesta se devuelve entera', async () => {
    mocks.limit.mockResolvedValue(new Response('slow down', { status: 429 }))
    const { token } = sembrar({})
    const res = await pedido(token)
    expect(res.status).toBe(429)
    expect(fx.transactions).toBe(0)
  })
})

describe('estados muertos, cada uno con su causa exacta', () => {
  it('desconocido → 404 y no se confirma nada', async () => {
    const token = generatePhoneLinkToken()
    const res = await pedido(token)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'link_not_found' })
  })

  it('vencido → 410, y el toque lo marca y destruye lo que quedara del sobre', async () => {
    const { token } = sembrar({ expiresAt: VENCIDO })
    fx.payloadRows.push({ id: 'p1', linkId: 'link-1', kind: 'mic', mime: 'audio/webm', sizeBytes: 10, contentEncrypted: 'ENC:x', expiresAt: VIVO, consumedAt: null })
    const res = await pedido(token)
    expect(res.status).toBe(410)
    expect(await res.json()).toEqual({ error: 'link_expired' })
    expect(fx.phoneLinkRows[0]!['status']).toBe('expired')
    expect(fx.payloadRows).toEqual([])
    expect(fx.audits).toHaveLength(1)
    expect(fx.audits[0]!.action).toBe('phone_link.expire')
    expect(fx.audits[0]!.values['metadata']).toMatchObject({ purpose: 'mic', reason: 'link_expired' })
    expect(fx.audits[0]!.values['userId']).toBe('phone:no-account')
  })

  it('revocado → 410 y no se toca nada', async () => {
    const { token } = sembrar({ status: 'revoked' })
    const res = await pedido(token)
    expect(res.status).toBe(410)
    expect(await res.json()).toEqual({ error: 'link_revoked' })
    expect(fx.phoneLinkRows[0]!['status']).toBe('revoked')
    expect(fx.audits).toEqual([])
  })

  it('ya usado → 410: el teléfono ya no tiene nada que hacer acá', async () => {
    const { token } = sembrar({ status: 'received', usedAt: new Date('2026-12-11T14:58:00.000Z') })
    const res = await pedido(token)
    expect(res.status).toBe(410)
    expect(await res.json()).toEqual({ error: 'link_already_used' })
    expect(fx.audits).toEqual([])
  })
})

describe('un enlace vivo', () => {
  it('de micrófono: propósito y vencimiento, y NADA más (ni sujeto ni código ni estudio)', async () => {
    const { token } = sembrar({})
    const res = await pedido(token)
    expect(res.status).toBe(200)
    const answer = (await res.json()) as Record<string, unknown>
    expect(Object.keys(answer).sort()).toEqual(['expiresAt', 'purpose'])
    expect(answer['purpose']).toBe('mic')
    expect(answer['expiresAt']).toBe(VIVO.toISOString())
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(fx.audits).toHaveLength(1)
    expect(fx.audits[0]!.action).toBe('phone_link.redeem')
    expect(fx.audits[0]!.values['metadata']).toEqual({ purpose: 'mic' })
  })

  it('de constancia: el texto tal como se ancló, con su versión', async () => {
    const shown = resolveConsentText('v1')!
    const { token } = sembrar({ purpose: 'consent', consentTextSha256: consentTextSha256(shown.text), consentVersion: 'v1' })
    const res = await pedido(token)
    expect(res.status).toBe(200)
    const answer = (await res.json()) as Record<string, unknown>
    expect(Object.keys(answer).sort()).toEqual(['consent', 'expiresAt', 'purpose'])
    expect(answer['consent']).toEqual({ text: shown.text, version: 'v1' })
  })

  it('de constancia con el texto cambiado: 409, sin mostrar otro y sin registrar canje', async () => {
    const { token } = sembrar({ purpose: 'consent', consentTextSha256: 'deadbeef'.repeat(8), consentVersion: 'v1' })
    const res = await pedido(token)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'consent_text_changed' })
    expect(fx.audits).toEqual([])
  })
})
