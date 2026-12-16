/**
 * Modelo canónico del paquete de visita (ADR
 * docs/decisions/paquete-de-visita-salida-hce.md, §2).
 *
 * Regla central: la historia clínica del centro es SIEMPRE la fuente; este
 * paquete es una COPIA DE TRABAJO para trasladar y su cabecera lo dice. El
 * mismo modelo alimenta el nivel A (copiar/pegar) y el futuro nivel B
 * (FHIR/PDF), así que lo que acá se decide sobre faltantes vale para todos.
 *
 * Tres estados para el dato faltante (§2.4, regla de Santiago): `stated`
 * (el texto lo afirma), `not_mentioned` (no se dictó: NO es negación
 * clínica) y `unknown` (hace falta para algo y no está resuelto). Prohibido
 * convertir un faltante en «No» / «Negativo» en cualquier nivel.
 *
 * Lo que NUNCA lleva (§2.5): audio, coordenadas, datos de otros sujetos,
 * identificadores directos del paciente (nombre, DNI, teléfono), secretos.
 * El consentimiento y la presencialidad viajan como HECHOS: versión, hora y
 * huella; estado y lado faltante — sin metros, sin trazo, sin texto completo.
 */

/** Cabecera fija de toda salida visible (§2.1): literal, dos líneas. */
export const WORK_COPY_DISCLAIMER =
  'Copia de trabajo — la fuente es la historia clínica del centro.\n' +
  'Lo que sigue es la evolución guardada en Alphi para trasladar a la HCE; no reemplaza el registro oficial del centro.'

/** El dato está en el texto; el dato no se dictó (no es negación); hace falta y no está resuelto. */
export type ValueStatus = 'stated' | 'not_mentioned' | 'unknown'

/** Un apartado de la evolución, con los mismos ids/títulos que el dictado. */
export interface VisitPackageSection {
  /** Id estable del apartado de la plantilla (p. ej. `vitales`). */
  id: string
  title: string
  valueStatus: ValueStatus
  /** Solo si `stated`: texto listo para pegar en la HCE del centro. */
  text?: string
}

/** Aviso que el médico ya ve hoy antes de guardar, como metadato — no un diagnóstico. */
export interface VisitPackageFlag {
  id: string
  /** Versión legible para la copia de trabajo (p. ej. «3 correcciones mientras dictaba»). */
  label: string
}

/** Hechos del consentimiento, sin trazo ni texto completo (§2.3). */
export interface VisitPackageConsent {
  consentRecorded: boolean
  consentTextVersion: string | null
  /** Hora del servidor, ISO. */
  consentRecordedAt: string | null
  consentTextSha256: string | null
}

/**
 * Presencialidad como hecho, SIN distancia ni coordenadas (§2.3): los estados
 * son los de presence.ts. `far` se RENDERIZA «a revisar»; `no_data` jamás se
 * lee como «no presencial» — es un faltante, no una conclusión.
 */
export interface VisitPackagePresence {
  presenceStatus: 'verified' | 'far' | 'no_data'
  /** Solo si `no_data`: qué toma falta. */
  missingSide: 'consent' | 'recording' | 'both' | null
}

/** El paquete completo (§2). Serializable a JSON tal cual. */
export interface VisitPackage {
  workCopyDisclaimer: string
  organizationId: string
  studyId: string
  subjectCode: string
  /** Visita del cronograma: rótulo de la evolución y, si existe registro, fecha. */
  visit: { label: string | null; occurredOn: string | null }
  /** Instante del servidor al cerrar la visita, ISO. */
  recordedAt: string
  /** Identificador del profesional que guardó la evolución (`author_user_id`). */
  author: string
  /** ≥ 1; cada cambio sustantivo del contenido exportable crea versión nueva (§4). */
  packageVersion: number
  sections: VisitPackageSection[]
  /** Texto corrido si la evolución no vino por plantilla (§2.2). */
  freeText: string | null
  flags: VisitPackageFlag[]
  consent: VisitPackageConsent
  presence: VisitPackagePresence
  /** SHA-256 del cuerpo exportable (§4): prueba de qué copia es esta. */
  contentHash: string
  generatedAt: string
  generatedBy: string
}
