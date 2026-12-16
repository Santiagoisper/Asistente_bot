import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { resetPhoneLinksFixture, fx, makePhoneLinksDbMock } from './phone-links-db-fixture'

/**
 * Evidencia guardada que no se deja leer: no tiene el formato del cifrado
 * (invalid_payload), descifra a algo que no es un número, o está cifrada con
 * otra clave (decryption_failed). Mismo criterio que su par del perfil
 * guardado (readStoredProfile + patient-profile-undecodable.test.ts): lo que
 * es de la FILA degrada esa fila a «sin dato» — la lectura sigue, la ficha no
 * se rompe, no hay 500 — y lo que es del ENTORNO (clave equivocada: con
 * AES-GCM autenticado falla en todas las filas a la vez) sale como error de
 * configuración. En los registros solo ids y códigos: jamás el texto del
 * error ni coordenadas.
 */
vi.mock('@ichtys/db', async (importOriginal) => makePhoneLinksDbMock(await importOriginal<typeof import('@ichtys/db')>()))

import { PhiCryptoError, encryptPhiField } from '@ichtys/crypto'
import { encryptClinicalContent, PhiConfigError } from '../../subjects/phi-fields'
import { evaluatePresenceForSubject, listLocationEvidence } from '../location-evidence'
import { presenceViewForSubject } from '../presence-view'

const ORG = '33333333-3333-4333-8333-333333333333'
const STUDY = '11111111-1111-4111-8111-111111111111'
const SUBJECT = '22222222-2222-4222-8222-222222222222'
const SCOPE = { orgId: ORG, studyId: STUDY, subjectId: SUBJECT }
const savedKey = process.env.PHI_ENCRYPTION_KEY
const KEY = '0f1e2d3c4b5a69788796a5b4c3d2e1f0'.repeat(2)
const OTHER_KEY = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'.repeat(2)
/** Texto con forma de coordenada: si se filtrara a un registro, el test lo caza. */
const SEÑUELO = 'no-es-cifrado -34.6037 -58.3816'

let logged: MockInstance<typeof console.error>

/** Una fila de evidencia tal como la deja el INSERT real, con overrides. */
function sembrar(overrides: Record<string, unknown>): void {
  fx.locationEvidenceRows.push({
    id: `evid-${fx.locationEvidenceRows.length + 1}`,
    organizationId: ORG,
    studyId: STUDY,
    subjectId: SUBJECT,
    moment: 'consent',
    linkId: null,
    latitudeEncrypted: null,
    longitudeEncrypted: null,
    accuracyMEncrypted: null,
    missingReason: null,
    takenAt: new Date('2026-12-16T15:00:00.000Z'),
    ...overrides,
  })
}

/** Fila sana con posición (cifrada con la clave del entorno). */
const posicion = (moment: 'consent' | 'recording'): void =>
  sembrar({
    moment,
    latitudeEncrypted: encryptClinicalContent('-34.6037'),
    longitudeEncrypted: encryptClinicalContent('-58.3816'),
    accuracyMEncrypted: encryptClinicalContent('18'),
  })

beforeAll(() => {
  process.env.PHI_ENCRYPTION_KEY = KEY
})
afterAll(() => {
  if (savedKey === undefined) delete process.env.PHI_ENCRYPTION_KEY
  else process.env.PHI_ENCRYPTION_KEY = savedKey
})
beforeEach(() => {
  process.env.PHI_ENCRYPTION_KEY = KEY
  resetPhoneLinksFixture()
  logged = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  logged.mockRestore()
})

describe('fila que no se deja leer (lo que es de la fila)', () => {
  it('sin el formato del cifrado → esa fila cuenta como «sin dato», la lectura sigue', async () => {
    sembrar({ latitudeEncrypted: SEÑUELO, longitudeEncrypted: SEÑUELO, accuracyMEncrypted: SEÑUELO })
    const evidence = await listLocationEvidence(SCOPE)
    expect(evidence).toHaveLength(1)
    // Fila inconsistente: posición null SIN motivo — presence.ts la lee como «sin dato».
    expect(evidence[0]!.point).toEqual({ latitude: null, longitude: null, accuracyM: null, missingReason: null })
  })

  it('descifra pero no es un número → lo mismo: fila ilegible, no un error', async () => {
    sembrar({ latitudeEncrypted: encryptClinicalContent('no-es-numero'), longitudeEncrypted: encryptClinicalContent('tampoco') })
    const evidence = await listLocationEvidence(SCOPE)
    expect(evidence[0]!.point.latitude).toBeNull()
    expect(evidence[0]!.point.longitude).toBeNull()
  })

  it('la fila rota no se lleva puesta a la sana: la otra se lee entera', async () => {
    sembrar({ latitudeEncrypted: SEÑUELO, longitudeEncrypted: SEÑUELO })
    posicion('recording')
    const evidence = await listLocationEvidence(SCOPE)
    expect(evidence).toHaveLength(2)
    expect(evidence.find((item) => item.moment === 'recording')!.point.latitude).toBe(-34.6037)
  })

  it('la evaluación lo lee como «sin dato» apuntando al momento ilegible', async () => {
    sembrar({ latitudeEncrypted: SEÑUELO, longitudeEncrypted: SEÑUELO })
    posicion('recording')
    expect(await evaluatePresenceForSubject(SCOPE)).toEqual({ status: 'no_data', missing: 'consent' })
  })

  it('la vista tampoco se rompe: veredicto «sin dato», momento «unreadable», sin coordenadas', async () => {
    sembrar({ latitudeEncrypted: SEÑUELO, longitudeEncrypted: SEÑUELO })
    posicion('recording')
    const view = await presenceViewForSubject(SCOPE)
    expect(view.verdict).toBe('no_data')
    expect(view.missing).toBe('consent')
    expect(view.moments.consent.result).toBe('unreadable')
    expect(view.moments.recording.result).toBe('position')
    expect(JSON.stringify(view)).not.toContain('-34')
  })

  it('queda un registro operativo con ids y motivo, sin el texto ni coordenadas', async () => {
    sembrar({ latitudeEncrypted: SEÑUELO, longitudeEncrypted: SEÑUELO, accuracyMEncrypted: SEÑUELO })
    await listLocationEvidence(SCOPE)
    expect(logged.mock.calls).toEqual([
      [
        '[location-evidence] stored_position_unreadable',
        {
          code: 'location_evidence_unreadable',
          orgId: ORG,
          studyId: STUDY,
          subjectId: SUBJECT,
          issueCodes: ['invalid_payload'],
        },
      ],
    ])
    const text = JSON.stringify(logged.mock.calls)
    expect(text).not.toContain('-34.6037')
    expect(text).not.toContain('no-es-cifrado')
  })
})

describe('cifrada con otra clave (lo que es del entorno)', () => {
  const conOtraClave = (): void =>
    sembrar({
      latitudeEncrypted: encryptPhiField('-34.6037', OTHER_KEY),
      longitudeEncrypted: encryptPhiField('-58.3816', OTHER_KEY),
    })

  it('error de configuración al leer, evaluar y armar la vista, con registro y sin ningún dato', async () => {
    for (const run of [
      () => listLocationEvidence(SCOPE),
      () => evaluatePresenceForSubject(SCOPE),
      () => presenceViewForSubject(SCOPE),
    ] as const) {
      logged.mockClear()
      conOtraClave()
      await expect(run()).rejects.toBeInstanceOf(PhiConfigError)
      expect(logged.mock.calls).toEqual([
        [
          '[location-evidence] stored_position_undecryptable',
          { code: 'phi_decryption_failed', orgId: ORG, studyId: STUDY, subjectId: SUBJECT },
        ],
      ])
      expect(JSON.stringify(logged.mock.calls)).not.toContain('-34.6037')
      expect(JSON.stringify(logged.mock.calls)).not.toContain('-58.3816')
    }
  })
})

describe('lo que es del entorno no se confunde con una fila rota', () => {
  it('sin clave de cifrado: sigue saliendo PhiConfigError, sin registro propio', async () => {
    posicion('consent')
    delete process.env.PHI_ENCRYPTION_KEY
    await expect(listLocationEvidence(SCOPE)).rejects.toBeInstanceOf(PhiConfigError)
    expect(logged).not.toHaveBeenCalled()
  })

  it('con una clave mal formada: sale el PhiCryptoError crudo, no la marca de ilegible', async () => {
    posicion('consent')
    process.env.PHI_ENCRYPTION_KEY = 'no-es-una-clave'
    const err = await listLocationEvidence(SCOPE).then(
      () => null,
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(PhiCryptoError)
    expect((err as PhiCryptoError).code).toBe('invalid_key')
    expect(logged).not.toHaveBeenCalled()
  })
})

/**
 * Mutaciones L-003 (sed inverso, NUNCA git checkout --), sobre
 * lib/phone-links/location-evidence.ts:
 * 1. Sacar la rama `invalid_payload` del catch: los tests de «fila que no se
 *    deja leer» deben fallar porque listLocationEvidence/evaluatePresence
 *    RECHAZAN (PhiCryptoError crudo) en vez de degradar la fila.
 * 2. Sacar la rama `decryption_failed`: el test de otra clave debe fallar
 *    porque el error ya no es PhiConfigError (y no queda registro).
 */
