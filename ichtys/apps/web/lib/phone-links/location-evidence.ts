import { PhiCryptoError } from '@ichtys/crypto'
import { and, db, desc, eq, locationEvidence, type LocationEvidenceRow } from '@ichtys/db'
import type { DbTransaction } from '../audit/audited-write'
import { decryptClinicalContent, encryptClinicalContent, PhiConfigError } from '../subjects/phi-fields'
import type { LocationEvidencePoint, PresenceEvaluation } from './presence'
import { evaluatePresence } from './presence'
import type { PhoneLinkScope } from './store'

/**
 * Persistencia de la evidencia de presencialidad (D26). La ubicación es SOLO
 * evidencia: este módulo registra el hecho, nunca decide nada sobre el
 * consentimiento o la grabación que lo acompaña.
 *
 * Latitud, longitud y precisión viajan cifradas con la clave global de datos
 * clínicos (regla R5: columnas con sufijo _encrypted). En claro quedan solo
 * identificadores, el momento y —si no hubo posición— el motivo de la ausencia.
 * La hora es la del servidor (`takenAt`), no la del teléfono.
 */

export type LocationMoment = 'consent' | 'recording'

/** Posición tal como la manda el teléfono (ya validada por zod en el borde de la API). */
export interface LocationPositionInput {
  latitude: number
  longitude: number
  /** Metros de incertidumbre reportados por el navegador; opcional. */
  accuracyM?: number
}

export interface NewLocationEvidenceInput {
  moment: LocationMoment
  /** Enlace desde el que se tomó; null si la vía no pasa por un enlace. */
  linkId: string | null
  /** Posición O motivo de ausencia — exactamente uno de los dos. */
  position?: LocationPositionInput
  missingReason?: 'denied' | 'no_signal' | 'unsupported'
  /** La misma `now` de la transacción que la llama. */
  takenAt: Date
}

/**
 * Guarda una evidencia. Cifra campo por campo: la latitud, la longitud y la
 * precisión por separado, como el resto de los campos clínicos de la casa.
 * Solo INSERT, dentro de la transacción del endpoint (R3: dato y registro juntos).
 */
export async function insertLocationEvidence(
  tx: DbTransaction,
  scope: PhoneLinkScope,
  input: NewLocationEvidenceInput,
): Promise<LocationEvidenceRow> {
  // Invariante del tres estados, custodiada también acá (en el borde ya la exige zod).
  if ((input.position !== undefined) === (input.missingReason !== undefined)) {
    throw new Error('location_evidence_position_or_reason')
  }
  const [created] = await tx
    .insert(locationEvidence)
    .values({
      organizationId: scope.orgId,
      studyId: scope.studyId,
      subjectId: scope.subjectId,
      moment: input.moment,
      linkId: input.linkId,
      latitudeEncrypted: input.position ? encryptClinicalContent(String(input.position.latitude)) : null,
      longitudeEncrypted: input.position ? encryptClinicalContent(String(input.position.longitude)) : null,
      accuracyMEncrypted:
        input.position && input.position.accuracyM !== undefined
          ? encryptClinicalContent(String(input.position.accuracyM))
          : null,
      missingReason: input.missingReason ?? null,
      takenAt: input.takenAt,
    })
    .returning()
  if (!created) throw new Error('location_evidence_insert_failed')
  return created
}

/** Una evidencia ya descifrada, lista para presence.ts. */
export interface DecryptedLocationEvidence {
  moment: LocationMoment
  takenAt: Date
  linkId: string | null
  point: LocationEvidencePoint
}

/**
 * Descifra los campos numéricos de una fila con el MISMO criterio que su par
 * readStoredProfile (patient-profile-service.ts, pruebas
 * patient-profile-undecodable.test.ts):
 *
 * - Lo que es de la FILA (no tiene el formato del cifrado → invalid_payload,
 *   o descifra a algo que no es un número) degrada esa fila a «sin posición
 *   legible»: la lectura sigue, la ficha no se rompe, y queda un registro
 *   operativo con ids y motivo — jamás el texto descifrado ni coordenadas.
 * - Lo que es del ENTORNO no se disfraza de fila rota: una clave ausente ya
 *   sale como PhiConfigError desde decryptClinicalContent, y un texto que
 *   descifra el formato pero falla el AES-GCM (decryption_failed) casi solo
 *   pasa con la clave equivocada — y entonces pasa en TODAS las filas a la
 *   vez. Eso se registra y sale como PhiConfigError, que la ruta reporta
 *   como 503, igual que el perfil guardado.
 */
function decryptRowNumbers(
  scope: PhoneLinkScope,
  row: LocationEvidenceRow,
): { latitude: number | null; longitude: number | null; accuracyM: number | null } {
  const issueCodes: string[] = []
  /** Un campo: null explícito → null; ilegible → null (jamás NaN: eso inventaría posición). */
  const number = (cipher: string | null): number | null => {
    if (cipher === null) return null
    let plaintext: string
    try {
      plaintext = decryptClinicalContent(cipher)
    } catch (err) {
      if (err instanceof PhiCryptoError && err.code === 'invalid_payload') {
        issueCodes.push('invalid_payload')
        return null
      }
      if (err instanceof PhiCryptoError && err.code === 'decryption_failed') {
        console.error('[location-evidence] stored_position_undecryptable', {
          code: 'phi_decryption_failed',
          orgId: scope.orgId,
          studyId: scope.studyId,
          subjectId: scope.subjectId,
        })
        throw new PhiConfigError('La evidencia guardada no descifra con la clave de este entorno')
      }
      throw err
    }
    const value = Number.parseFloat(plaintext)
    if (!Number.isFinite(value)) {
      issueCodes.push('not_a_number')
      return null
    }
    return value
  }
  const latitude = number(row.latitudeEncrypted)
  const longitude = number(row.longitudeEncrypted)
  const accuracyM = number(row.accuracyMEncrypted)
  if (issueCodes.length > 0) {
    console.error('[location-evidence] stored_position_unreadable', {
      code: 'location_evidence_unreadable',
      orgId: scope.orgId,
      studyId: scope.studyId,
      subjectId: scope.subjectId,
      issueCodes: [...new Set(issueCodes)],
    })
  }
  return { latitude, longitude, accuracyM }
}

function rowToEvidence(row: LocationEvidenceRow, scope: PhoneLinkScope): DecryptedLocationEvidence {
  const { latitude, longitude, accuracyM } = decryptRowNumbers(scope, row)
  return {
    moment: row.moment,
    takenAt: row.takenAt,
    linkId: row.linkId,
    point: {
      latitude,
      longitude,
      accuracyM,
      // Si algún campo quedó ilegible, la fila queda inconsistente (posición
      // null SIN motivo) y presence.ts la lee como «sin dato»: no se inventa
      // ni posición ni motivo (regla del tres estados).
      missingReason: row.missingReason,
    },
  }
}

/** Las evidencias de un sujeto, de la más nueva a la más vieja. */
export async function listLocationEvidence(scope: PhoneLinkScope): Promise<DecryptedLocationEvidence[]> {
  const rows = await db
    .select()
    .from(locationEvidence)
    .where(
      and(
        eq(locationEvidence.organizationId, scope.orgId),
        eq(locationEvidence.studyId, scope.studyId),
        eq(locationEvidence.subjectId, scope.subjectId),
      ),
    )
    .orderBy(desc(locationEvidence.takenAt))
  return rows.map((row) => rowToEvidence(row, scope))
}

/**
 * Presencialidad del sujeto con la evidencia MÁS RECIENTE de cada momento.
 * La comparación vive en presence.ts (función pura); acá solo se juntan las piezas.
 */
export async function evaluatePresenceForSubject(
  scope: PhoneLinkScope,
  options: { thresholdM?: number } = {},
): Promise<PresenceEvaluation> {
  const evidence = await listLocationEvidence(scope)
  const latest = (moment: LocationMoment): LocationEvidencePoint | null =>
    evidence.find((item) => item.moment === moment)?.point ?? null
  return evaluatePresence(latest('consent'), latest('recording'), options)
}

/**
 * La tabla `location_evidence` (migración 0038) se aplica en la base aparte del
 * despliegue del código. Mientras no esté, la ruta de la vista responde 503 en
 * vez de romper con un 500 y la tarjeta de la ficha se oculta (misma convención
 * que subject_visits: Postgres avisa «relación inexistente» con 42P01, a veces
 * dentro de `cause`).
 */
export function isLocationEvidenceTableMissing(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && typeof e === 'object' && depth < 4; e = (e as { cause?: unknown }).cause, depth++) {
    if ((e as { code?: unknown }).code === '42P01') return true
  }
  return false
}
