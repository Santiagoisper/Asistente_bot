import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PhiCryptoError } from '@ichtys/crypto'

/**
 * GET de .../visit-package (nivel A del ADR paquete-de-visita-salida-hce.md):
 * el texto se arma en el servidor y la respuesta solo lleva eso. Cada rechazo
 * por su causa exacta: permisos como la ficha, 404 sin evolución legible, y la
 * clasificación del #323 (invalid_payload degrada la fila, decryption_failed y
 * la clave ausente son del entorno → 503). Y la prueba de fuga: ni distancia,
 * ni coordenadas, ni el texto del consentimiento viajan en el texto copiado.
 */
const mocks = vi.hoisted(() => {
  class MockAccessError extends Error {
    constructor(message: string, readonly status: 401 | 403 | 404) {
      super(message)
    }
  }
  return {
    AccessError: MockAccessError,
    validateSubjectAccess: vi.fn(),
    limit: vi.fn(),
    listEvolutions: vi.fn(),
    listConsents: vi.fn(),
    presenceView: vi.fn(),
    listVisits: vi.fn(),
    orgTimeZone: vi.fn(),
    writeAuditLog: vi.fn(),
    decrypt: vi.fn(),
  }
})

vi.mock('@ichtys/auth', () => ({
  validateSubjectAccess: mocks.validateSubjectAccess,
  handleApiError: (err: unknown) =>
    err instanceof mocks.AccessError ? new Response('denied', { status: err.status }) : new Response('Internal Server Error', { status: 500 }),
}))
vi.mock('../../../../../../../../lib/security/clinical-rate-limit', () => ({ clinicalRateLimit: mocks.limit }))
vi.mock('../../../../../../../../lib/subjects/evolution-reader', () => ({ listSubjectEvolutions: mocks.listEvolutions }))
vi.mock('../../../../../../../../lib/phone-links/store', () => ({ listSubjectConsents: mocks.listConsents }))
vi.mock('../../../../../../../../lib/phone-links/presence-view', () => ({ presenceViewForSubject: mocks.presenceView }))
vi.mock('../../../../../../../../lib/phone-links/location-evidence', () => ({ isLocationEvidenceTableMissing: () => false }))
vi.mock('../../../../../../../../lib/visitas/visit-store', () => ({ listSubjectVisits: mocks.listVisits }))
vi.mock('../../../../../../../../lib/os/org-settings', () => ({ loadOrgTimeZone: mocks.orgTimeZone }))
vi.mock('../../../../../../../../lib/chat/persistence', () => ({ writeAuditLog: mocks.writeAuditLog }))
vi.mock('../../../../../../../../lib/subjects/phi-fields', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../../../../lib/subjects/phi-fields')>()),
  decryptClinicalContent: mocks.decrypt,
}))

import { GET } from '../route'

const STUDY = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '22222222-2222-4222-8222-222222222222'
const params = { params: Promise.resolve({ id: STUDY, subjectId: SUBJECT }) }
const context = { orgId: 'org-1', userId: 'user_medica', study: { id: STUDY }, subject: { id: SUBJECT, subjectCode: 'S-0001' } }
const pedido = () => new Request('http://test/x')

/** La evolución vigente más reciente, ya descifrada por el mock de phi-fields. */
const EVOLUTION_RECENT = {
  id: 'evo-2',
  visitLabel: 'Visita 3',
  contentEncrypted: 'cipher-recent',
  authorUserId: 'user_medica',
  dictationTakes: 2,
  createdAt: new Date('2026-12-16T13:42:11.000Z'),
  voided: null,
}
const EVOLUTION_OLDER = {
  id: 'evo-1',
  visitLabel: null,
  contentEncrypted: 'cipher-older',
  authorUserId: 'user_medica',
  dictationTakes: null,
  createdAt: new Date('2026-12-10T11:00:00.000Z'),
  voided: null,
}
const TEXT_RECENT = 'Motivo de la visita: Control programado.\nSignos vitales: No mencionado.'
const TEXT_OLDER = 'Paciente estable.'

const VISTA_VERIFICADA = {
  verdict: 'verified',
  distanceM: 29,
  thresholdM: 122,
  missing: null,
  moments: {
    consent: { registered: true, takenAt: '2026-12-16T15:00:00.000Z', result: 'position' },
    recording: { registered: true, takenAt: '2026-12-16T15:04:00.000Z', result: 'position' },
  },
} as const

const CONSENTS = [
  {
    id: 'consent-1',
    recordedAt: new Date('2026-12-16T12:58:02.000Z'),
    receivedAt: new Date('2026-12-16T12:58:02.000Z'),
    consentTextVersion: '1',
    consentTextSha256: 'ab'.repeat(32),
    // Viajan cifrados hacia la ruta de la tarjeta; acá existen solo para
    // probar que NUNCA entran al texto del paquete.
    consentTextSnapshotEncrypted: 'snapshot-cipher',
    strokesEncrypted: 'strokes-cipher',
  },
]

const VISITS = [
  {
    id: 'v1',
    kind: 'done',
    visitName: 'Visita 3',
    visitOrder: 1,
    occurredOn: '2026-12-16',
    voidsId: null,
    recordedBy: 'user_medica',
    recordedAt: '2026-12-16T13:50:00.000Z',
    reason: null,
  },
]

beforeEach(() => {
  vi.clearAllMocks()
  mocks.validateSubjectAccess.mockReset().mockResolvedValue(context)
  mocks.limit.mockReset().mockResolvedValue(null)
  mocks.listEvolutions.mockReset().mockResolvedValue([EVOLUTION_RECENT, EVOLUTION_OLDER])
  mocks.decrypt.mockReset().mockImplementation((cipher: string) => {
    if (cipher === 'cipher-recent') return TEXT_RECENT
    if (cipher === 'cipher-older') return TEXT_OLDER
    throw new Error('unexpected cipher')
  })
  mocks.listConsents.mockReset().mockResolvedValue(CONSENTS)
  mocks.presenceView.mockReset().mockResolvedValue(VISTA_VERIFICADA)
  mocks.listVisits.mockReset().mockResolvedValue(VISITS)
  mocks.orgTimeZone.mockReset().mockResolvedValue('America/Argentina/Buenos_Aires')
  mocks.writeAuditLog.mockReset().mockResolvedValue(undefined)
})

describe('quién puede', () => {
  it('pide exactamente lo mismo que la ficha (validateSubjectAccess sin require); sin acceso no se lee nada', async () => {
    mocks.validateSubjectAccess.mockRejectedValue(new mocks.AccessError('no', 403))
    const res = await GET(pedido(), params)
    expect(res.status).toBe(403)
    expect(mocks.validateSubjectAccess).toHaveBeenLastCalledWith(SUBJECT, STUDY)
    expect(mocks.listEvolutions).not.toHaveBeenCalled()
    expect(mocks.writeAuditLog).not.toHaveBeenCalled()
  })

  it('sujeto de otra organización o estudio: 404 del acceso, sin lecturas clínicas', async () => {
    mocks.validateSubjectAccess.mockRejectedValue(new mocks.AccessError('nope', 404))
    const res = await GET(pedido(), params)
    expect(res.status).toBe(404)
    expect(mocks.listEvolutions).not.toHaveBeenCalled()
  })

  it('sesión vencida: 401', async () => {
    mocks.validateSubjectAccess.mockRejectedValue(new mocks.AccessError('auth', 401))
    expect((await GET(pedido(), params)).status).toBe(401)
  })
})

describe('sin evolución guardada', () => {
  it('404 con código estable, sin armar paquete ni registrar copia', async () => {
    mocks.listEvolutions.mockResolvedValue([])
    const res = await GET(pedido(), params)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'no_saved_evolution' })
    expect(mocks.listConsents).not.toHaveBeenCalled()
    expect(mocks.writeAuditLog).not.toHaveBeenCalled()
  })
})

describe('clasificación del descifrado (mismo criterio que readStoredProfile, #323)', () => {
  it('invalid_payload en la más reciente: esa fila cuenta como si no estuviera y el paquete sale con la anterior legible', async () => {
    mocks.decrypt.mockImplementation((cipher: string) => {
      if (cipher === 'cipher-recent') throw new PhiCryptoError('invalid_payload', 'no es un payload del cifrado')
      return TEXT_OLDER
    })
    const res = await GET(pedido(), params)
    expect(res.status).toBe(200)
    const { text } = (await res.json()) as { text: string }
    // El paquete es de la ANTERIOR: su texto está, el de la ilegible no.
    expect(text).toContain('Paciente estable.')
    expect(text).not.toContain('Control programado')
  })

  it('invalid_payload en TODAS las vigentes: no queda paquete, 404 (no 500)', async () => {
    // decryptClinicalContent es síncrona: el rechazo se simula con throw, no
    // con una promesa (la ruta no espera nada acá).
    mocks.decrypt.mockImplementation(() => {
      throw new PhiCryptoError('invalid_payload', 'no es un payload del cifrado')
    })
    const res = await GET(pedido(), params)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'no_saved_evolution' })
  })

  it('decryption_failed es del entorno: 503, sin disfrazarlo de fila rota', async () => {
    mocks.decrypt.mockImplementation(() => {
      throw new PhiCryptoError('decryption_failed', 'aes-gcm')
    })
    const res = await GET(pedido(), params)
    expect(res.status).toBe(503)
    expect(mocks.writeAuditLog).not.toHaveBeenCalled()
  })

  it('clave ausente (PhiConfigError de decryptClinicalContent): 503', async () => {
    const { PhiConfigError } = await import('../../../../../../../../lib/subjects/phi-fields')
    mocks.decrypt.mockImplementation(() => {
      throw new PhiConfigError('falta la clave')
    })
    const res = await GET(pedido(), params)
    expect(res.status).toBe(503)
  })
})

describe('el texto que se copia', () => {
  it('sale armado en el servidor: cabecera de copia de trabajo, identificación, faltantes jamás «No»', async () => {
    const res = await GET(pedido(), params)
    expect(res.status).toBe(200)
    const { text } = (await res.json()) as { text: string }
    expect(text).toContain('Copia de trabajo — la fuente es la historia clínica del centro.')
    expect(text).toContain('Sujeto: S-0001')
    expect(text).toContain('Visita: Visita 3')
    // La visita registrada es un día: sin hora inventada.
    expect(text).toContain('Visita registrada: 16/12/2026')
    expect(text).toContain('Registrada: 16/12/2026, 10:42:11')
    expect(text).toContain('Autor: user_medica')
    expect(text).toContain('[vitales: no mencionado]')
    expect(text).toContain('Presencialidad de la visita: verificada')
    expect(text).toContain('Constancia de conformidad del paciente: texto 1 · 16/12/2026, 09:58:02 · huella abababababab…')
    expect(text).toContain('Dictado en 2 tomas')
    expect(text).toContain('Copia verificable: versión 1 · contenido ')
  })

  it('la respuesta SOLO lleva el texto: ni distancia, ni coordenadas, ni el texto o la rúbrica del consentimiento', async () => {
    const res = await GET(pedido(), params)
    const body = await res.text()
    // El texto y la rúbrica del consentimiento están cifrados en la fila y no
    // se descifran para armar el paquete: no pueden estar en la respuesta.
    expect(body).not.toContain('snapshot-cipher')
    expect(body).not.toContain('strokes-cipher')
    const { text } = JSON.parse(body) as { text: string }
    // La vista trae distancia y umbral (29 m / 122 m): el paquete no lleva
    // metros — se prueba por concepto, no por número crudo (el hash del pie
    // es hex y podría contener cualquier dígito).
    expect(text).not.toMatch(/metro|distancia|umbral|latitude|longitude|coordenada/i)
    expect(text).not.toMatch(/\bDNI\b|tel[eé]fono/i)
  })

  it('la copia queda registrada (R3) sin contenido clínico', async () => {
    await GET(pedido(), params)
    expect(mocks.writeAuditLog).toHaveBeenCalledTimes(1)
    const [entry] = mocks.writeAuditLog.mock.calls[0] as unknown as [{ action: string; metadata: Record<string, unknown> }]
    expect(entry.action).toBe('visit_package.copy')
    expect(entry.metadata).toMatchObject({ evolutionId: 'evo-2', presenceStatus: 'verified', consentRecorded: true, packageVersion: 1 })
    expect(JSON.stringify(entry.metadata)).not.toContain('Control programado')
  })

  it('sin constancia registrada: la línea dice «sin registro», sin inventar', async () => {
    mocks.listConsents.mockResolvedValue([])
    const { text } = (await (await GET(pedido(), params)).json()) as { text: string }
    expect(text).toContain('Constancia de conformidad del paciente: sin registro en Alphi')
  })
})
