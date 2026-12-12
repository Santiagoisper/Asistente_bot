import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { decryptPhiField } from '@ichtys/crypto'
import { consentTextSha256, currentConsentText, resolveConsentText } from '../consent-text'
import { PhoneLinkError, buildAudioEnvelope, buildConsentRecord, isPayloadExpired, phoneLinkExpiry, phoneLinkTtlMinutes, phonePayloadExpiry } from '../service'
import { generatePhoneLinkToken, hashPhoneLinkToken, parsePhoneLinkToken } from '../tokens'

/**
 * Las piezas del enlace que se prueban solas: el token (solo su hash en la
 * base), el texto de la constancia (versionado y sin palabras vedadas, R7),
 * las vidas cortas (D26) y el sobre cifrado (R5, con cifrado REAL).
 */

beforeEach(() => {
  process.env.PHI_ENCRYPTION_KEY = 'a'.repeat(64)
})
afterEach(() => {
  delete process.env.PHONE_LINK_TTL_MINUTES
  delete process.env.PHI_ENCRYPTION_KEY
})

describe('token', () => {
  it('nace con la forma justa: 43 caracteres de base64url, sin + ni /', () => {
    const token = generatePhoneLinkToken()
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(token).not.toMatch(/[+/=]/)
  })

  it('dos tokens nunca salen iguales', () => {
    expect(generatePhoneLinkToken()).not.toBe(generatePhoneLinkToken())
  })

  it('el hash es sha256 en hex y no permite reconstruir el token', () => {
    const token = generatePhoneLinkToken()
    const hash = hashPhoneLinkToken(token)
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(hash).not.toContain(token)
    expect(hashPhoneLinkToken(token)).toBe(hash)
  })

  it.each([
    ['corto', 'abc'],
    ['largo', 'a'.repeat(44)],
    ['con carácter raro', 'aB+defghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ'],
    ['vacío', ''],
    ['número', null],
  ])('se corta antes de tocar nada: %s', (_n, raw) => {
    expect(parsePhoneLinkToken(raw as string | null)).toBeNull()
  })

  it('el token bien formado pasa entero y sin cambios', () => {
    const token = generatePhoneLinkToken()
    expect(parsePhoneLinkToken(token)).toBe(token)
  })
})

describe('texto de la constancia (R7)', () => {
  it('la versión vigente es v1 y su huella es estable', () => {
    const current = currentConsentText()
    expect(current.version).toBe('v1')
    expect(current.textSha256).toBe(consentTextSha256(current.text))
    expect(consentTextSha256(current.text)).toBe(consentTextSha256(current.text))
  })

  it('se sirve por versión: la misma siempre, la desconocida nunca', () => {
    expect(resolveConsentText('v1')?.text).toBe(currentConsentText().text)
    expect(resolveConsentText('v2')).toBeNull()
    expect(resolveConsentText(null)).toBeNull()
  })

  it('el texto nunca presenta una acción de firma (R7)', () => {
    for (const version of ['v1']) {
      const shown = resolveConsentText(version)
      if (!shown) throw new Error('falta el texto de la versión ' + version)
      expect(shown.text).not.toMatch(/firm/i)
      expect(shown.text).not.toMatch(/rúbrica|suscri/i)
    }
  })
})

describe('vidas cortas (D26)', () => {
  it('el enlace vive 15 minutos por default, configurable entre 1 y 60', () => {
    expect(phoneLinkTtlMinutes()).toBe(15)
    process.env.PHONE_LINK_TTL_MINUTES = '5'
    expect(phoneLinkTtlMinutes()).toBe(5)
    for (const fuera of ['0', '61', '-3', 'abc']) {
      process.env.PHONE_LINK_TTL_MINUTES = fuera
      expect(phoneLinkTtlMinutes()).toBe(15)
    }
  })

  it('el enlace vence a los minutos dichos de su creación', () => {
    const from = new Date('2026-12-11T15:00:00.000Z')
    expect(phoneLinkExpiry(from).toISOString()).toBe('2026-12-11T15:15:00.000Z')
  })

  it('el sobre vence a los 15 minutos del envío, y nunca más allá de su enlace', () => {
    const now = new Date('2026-12-11T15:00:00.000Z')
    const enlaceLejano = new Date('2026-12-11T16:00:00.000Z')
    const enlaceCercano = new Date('2026-12-11T15:05:00.000Z')
    expect(phonePayloadExpiry(now, enlaceLejano).toISOString()).toBe('2026-12-11T15:15:00.000Z')
    expect(phonePayloadExpiry(now, enlaceCercano).toISOString()).toBe('2026-12-11T15:05:00.000Z')
  })
})

describe('el sobre cifrado (R5)', () => {
  it('el audio viaja cifrado con la clave de los datos clínicos y vuelve entero', () => {
    const bytes = new Uint8Array([1, 2, 3, 0, 255, 128, 7, 94, 33, 200])
    const envelope = buildAudioEnvelope(bytes)
    expect(envelope.sizeBytes).toBe(10)
    expect(envelope.contentEncrypted).toMatch(/^v1:/)
    expect(envelope.contentEncrypted).not.toContain('AQID')
    const restored = Buffer.from(decryptPhiField(envelope.contentEncrypted), 'base64')
    expect(new Uint8Array(restored)).toEqual(bytes)
  })

  const linkV1 = { consentVersion: 'v1', consentTextSha256: consentTextSha256(resolveConsentText('v1')!.text) }
  const trazo = [[{ x: 1, y: 2, t: 0 }, { x: 3, y: 4, t: 120 }]]

  it('la constancia guarda el texto mostrado, su huella, el trazo y cuándo', () => {
    const recordedAt = new Date('2026-12-11T15:02:00.000Z')
    const record = buildConsentRecord(linkV1 as never, true, trazo, { w: 320, h: 240 }, recordedAt)
    const plain = JSON.parse(decryptPhiField(record.contentEncrypted)) as Record<string, unknown>
    expect(plain['text']).toBe(resolveConsentText('v1')!.text)
    expect(plain['version']).toBe('v1')
    expect(plain['textSha256']).toBe(linkV1.consentTextSha256)
    expect(plain['accepted']).toBe(true)
    expect(plain['strokes']).toEqual(trazo)
    expect(plain['recordedAt']).toBe(recordedAt.toISOString())
  })

  it('se rechaza con su causa si el texto ya no coincide con la huella anclada', () => {
    const drifted = { consentVersion: 'v1', consentTextSha256: 'deadbeef'.repeat(8) }
    expect(() => buildConsentRecord(drifted as never, true, trazo, { w: 320, h: 240 }, new Date())).toThrow(PhoneLinkError)
    try {
      buildConsentRecord(drifted as never, true, trazo, { w: 320, h: 240 }, new Date())
    } catch (err) {
      expect((err as PhoneLinkError).code).toBe('consent_text_changed')
    }
  })

  it('se rechaza con su causa si la versión ya no existe en el servidor', () => {
    const viejo = { consentVersion: 'v0', consentTextSha256: 'x' }
    try {
      buildConsentRecord(viejo as never, true, trazo, { w: 320, h: 240 }, new Date())
      expect.unreachable()
    } catch (err) {
      expect((err as PhoneLinkError).code).toBe('consent_text_changed')
    }
  })
})

describe('sobre vencido', () => {
  const base = { id: 'p1', linkId: 'l1', kind: 'mic' as const, mime: 'audio/webm', sizeBytes: 10, contentEncrypted: 'v1:x', consumedAt: null }

  it('venció solo si no se retiró y pasó su fecha', () => {
    expect(isPayloadExpired({ ...base, expiresAt: new Date('2026-12-11T14:00:00.000Z') }, new Date('2026-12-11T15:00:00.000Z'))).toBe(true)
    expect(isPayloadExpired({ ...base, expiresAt: new Date('2026-12-11T16:00:00.000Z') }, new Date('2026-12-11T15:00:00.000Z'))).toBe(false)
  })

  it('uno retirado no está vencido aunque haya pasado su fecha', () => {
    expect(isPayloadExpired({ ...base, consumedAt: new Date('2026-12-11T14:30:00.000Z'), expiresAt: new Date('2026-12-11T14:00:00.000Z') }, new Date('2026-12-11T15:00:00.000Z'))).toBe(false)
  })
})
