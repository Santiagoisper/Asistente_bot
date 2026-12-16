import { and, db, desc, eq, locationEvidence, type LocationEvidenceRow } from '@ichtys/db'
import type { DbTransaction } from '../audit/audited-write'
import { decryptClinicalContent, encryptClinicalContent } from '../subjects/phi-fields'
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

/** Descifra un campo numérico; null o ilegible → null (jamás NaN: eso inventaría posición). */
function decryptNumber(cipher: string | null): number | null {
  if (cipher === null) return null
  const value = Number.parseFloat(decryptClinicalContent(cipher))
  return Number.isFinite(value) ? value : null
}

function rowToEvidence(row: LocationEvidenceRow): DecryptedLocationEvidence {
  const latitude = decryptNumber(row.latitudeEncrypted)
  const longitude = decryptNumber(row.longitudeEncrypted)
  return {
    moment: row.moment,
    takenAt: row.takenAt,
    linkId: row.linkId,
    point: {
      latitude,
      longitude,
      accuracyM: decryptNumber(row.accuracyMEncrypted),
      // Si el descifrado devolvió basura en lat o lng, la fila queda inconsistente
      // (posición null SIN motivo) y presence.ts la lee como «sin dato»: no se
      // inventa ni posición ni motivo (regla del tres estados).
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
  return rows.map(rowToEvidence)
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
