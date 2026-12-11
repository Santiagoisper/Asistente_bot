import {
  extractFactsFromEvolution,
  mergeExtractions,
  mergeProfileWithExtraction,
  parsePatientProfile,
  patientProfileSchema,
  redactPhiForLlm,
  type PatientProfile,
  type PendingProfileProposal,
} from '@ichtys/clinical'
import { applyProposalEdits, ProposalEditError, type ProposalEdits } from './proposal-edits'
import { and, db, eq, getOrgLlmApiKeys, patientProfiles, recordUsage } from '@ichtys/db'
import { PhiCryptoError } from '@ichtys/crypto'
import { runWithLlmFallback } from '@ichtys/llm'
import { generateObject } from 'ai'
import { insertAuditLog, type DbTransaction } from '../audit/audited-write'
import type { AuditLogParams } from '../chat/persistence'
import { labReviewMarker } from './lab-review-marker'
import { llmFactsSchema, normalizeLlmFacts } from './llm-facts'
import { decryptStoredProfile, encryptProfileJson, PhiConfigError } from './phi-fields'
import { safeIssuePath } from './profile-issue-path'
import { nextVersion, whereProfileUnchanged, type ProfileScope } from './profile-version'

// El esquema vive en `llm-facts.ts`; se reexporta porque hay pruebas que miden su tamaño (A7).
export { llmFactsSchema }

function httpStatusFromError(err: object): number | null {
  for (const candidate of [(err as { status?: unknown }).status, (err as { statusCode?: unknown }).statusCode]) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate
  }
  return null
}

/**
 * Resumen seguro de un error de proveedor para logs: nombre de la clase y status
 * HTTP. Nunca el mensaje completo: los errores del SDK de IA repiten en el
 * mensaje el prompt enviado (PHI redactada, pero igual es texto clínico) o parte
 * de la respuesta del modelo.
 */
function summarizeLlmError(err: unknown): string {
  if (typeof err !== 'object' || err === null) return typeof err
  const name = err instanceof Error && err.name ? err.name : 'Error'
  const status = httpStatusFromError(err)
  return status === null ? name : `${name} (status ${status})`
}

async function extractFactsWithLlm(
  orgId: string,
  studyId: string,
  redactedContent: string,
): Promise<{ extraction: ReturnType<typeof extractFactsFromEvolution>; generatedBy: { provider: string; model: string } } | null> {
  const orgApiKeys = await getOrgLlmApiKeys(orgId).catch(() => null)

  try {
    let responseModel: string | null = null
    const { result, provider, modelId, usage, keySource } = await runWithLlmFallback(
      // Solo Anthropic, sin respaldo en otro proveedor: es el único registrado
      // para esta función en AI-GOVERNANCE.md, y cambiarlo es un cambio
      // controlado (R6). Con preferencia explícita la cadena es de uno; si no
      // responde, quedan las reglas y el texto clínico no sale hacia otro lado.
      { purpose: 'clinical-extract', orgApiKeys, providerPreference: 'anthropic' },
      async (model, _provider, reportUsage, signal) => {
        const response = await generateObject({
          model,
          abortSignal: signal,
          schema: llmFactsSchema,
          // Paso 1 (A7): mismo modo de salida que el medido (jsonTool) y
          // temperature explícita — ai 7 ya no manda 0 por defecto.
          providerOptions: { anthropic: { structuredOutputMode: 'jsonTool' } },
          temperature: 0,
          instructions: `Sos un extractor clínico para ensayos. Devolvé SOLO datos estructurados presentes en el texto.
No inventes valores. Si un dato no está explícito, usá null (o una lista vacía).
Labs comunes: HbA1c (%), glucosa (mg/dL), creatinina, eGFR.
Medicaciones: nombre genérico, dosis y frecuencia si aparecen.`,
          prompt: redactedContent.slice(0, 8000),
          maxOutputTokens: 1024,
        })
        reportUsage({ inputTokens: response.usage?.inputTokens ?? 0, outputTokens: response.usage?.outputTokens ?? 0 })
        // El modelo que el proveedor dijo que respondió: es lo que vale como evidencia (R6).
        responseModel = response.response?.modelId || null
        return response.object
      },
    )

    await recordUsage({
      orgId,
      studyId,
      userId: null,
      kind: 'clinical_extraction',
      provider,
      model: modelId,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      keySource: keySource === 'none' ? 'platform' : keySource,
    })

    return { extraction: normalizeLlmFacts(result), generatedBy: { provider, model: responseModel || modelId } }
  } catch (err) {
    console.error('[clinical-extract] LLM extraction failed:', summarizeLlmError(err))
    return null
  }
}

/**
 * Registro operativo de un perfil guardado que no valida. La pantalla le pide a la persona
 * que avise a soporte; esto es lo que soporte busca: de qué organización, estudio y sujeto
 * es, y qué campo está roto. Lleva la ruta del primer dato que falló, el motivo que da el
 * validador y cuántos fallaron. Nunca el valor, ni una clave que sea dato (`safeIssuePath`),
 * ni el mensaje del validador.
 */
function reportUnreadableProfile(
  operation: 'read' | 'write',
  scope: ProfileScope,
  issues: ReadonlyArray<{ code?: string; path: ReadonlyArray<PropertyKey> }>,
): void {
  const first = issues[0]
  console.error('[patient-profile] stored_profile_unreadable', {
    code: 'profile_unreadable',
    operation,
    orgId: scope.orgId,
    studyId: scope.studyId,
    subjectId: scope.subjectId,
    path: safeIssuePath(patientProfileSchema, first?.path ?? []),
    issueCode: first?.code ?? 'unknown',
    issueCount: issues.length,
  })
}

/**
 * Por qué lo guardado ni siquiera llegó a ser algo que validar: el texto no tiene el formato
 * del cifrado, o descifra y no es JSON.
 */
type UndecodableReason = 'invalid_payload' | 'not_json'

type StoredRead = { ok: true; value: unknown } | { ok: false; reason: UndecodableReason }

/**
 * Lee lo guardado en la fila. Lo que falla por la fila (formato, JSON) vuelve como motivo y
 * se trata igual que un perfil que no valida. Lo que falla por el entorno sigue saliendo
 * como error: marcarlo como perfil ilegible escondería un problema de configuración detrás
 * de un aviso clínico. Eso incluye un texto que no descifra: el formato no lleva
 * identificador de clave y con la clave correcta AES-GCM solo falla si los bytes se
 * alteraron, así que en la práctica quiere decir «clave equivocada», y pasa en todas las
 * filas a la vez. Sale como `PhiConfigError` (503) con su registro, para que se note.
 * Del error solo se usa el tipo: el mensaje de `JSON.parse` repite el comienzo del texto.
 */
function readStoredProfile(operation: 'read' | 'write', scope: ProfileScope, payload: string): StoredRead {
  try {
    return { ok: true, value: decryptStoredProfile(payload) }
  } catch (err) {
    if (err instanceof PhiCryptoError && err.code === 'invalid_payload') return { ok: false, reason: 'invalid_payload' }
    if (err instanceof SyntaxError) return { ok: false, reason: 'not_json' }
    if (err instanceof PhiCryptoError && err.code === 'decryption_failed') {
      console.error('[patient-profile] stored_profile_undecryptable', {
        code: 'phi_decryption_failed',
        operation,
        orgId: scope.orgId,
        studyId: scope.studyId,
        subjectId: scope.subjectId,
      })
      throw new PhiConfigError('El perfil guardado no descifra con la clave de este entorno')
    }
    throw err
  }
}

/** Mismo registro que `reportUnreadableProfile`, para lo que no llegó a validarse: no hay ruta ni datos que contar. */
function reportUndecodableProfile(operation: 'read' | 'write', scope: ProfileScope, reason: UndecodableReason): void {
  console.error('[patient-profile] stored_profile_unreadable', {
    code: 'profile_unreadable',
    operation,
    orgId: scope.orgId,
    studyId: scope.studyId,
    subjectId: scope.subjectId,
    path: '(sin leer)',
    issueCode: reason,
    issueCount: 0,
  })
}

/**
 * El perfil del sujeto y si lo guardado se pudo leer. `unreadable` usa la misma prueba que
 * la guarda de escritura: si lo guardado no valida (un dato mal formado, una versión que
 * este código no conoce, algo que no es un objeto) o ni siquiera se puede leer (no tiene el
 * formato del cifrado, no es JSON), el perfil devuelto es uno vacío y la marca lo dice. Sin la marca, la pantalla mostraba ese vacío como si no hubiera datos.
 */
export async function loadPatientProfileState(params: {
  orgId: string
  studyId: string
  subjectId: string
}): Promise<{ profile: PatientProfile; unreadable: boolean }> {
  const row = await db.query.patientProfiles.findFirst({
    where: and(
      eq(patientProfiles.organizationId, params.orgId),
      eq(patientProfiles.studyId, params.studyId),
      eq(patientProfiles.subjectId, params.subjectId),
    ),
  })

  if (!row) return { profile: parsePatientProfile({}), unreadable: false }
  const read = readStoredProfile('read', params, row.profileEncrypted)
  if (!read.ok) {
    reportUndecodableProfile('read', params, read.reason)
    return { profile: parsePatientProfile({}), unreadable: true }
  }
  const stored = patientProfileSchema.safeParse(read.value)
  if (stored.success) return { profile: stored.data, unreadable: false }
  reportUnreadableProfile('read', params, stored.error.issues)
  return { profile: parsePatientProfile({}), unreadable: true }
}

export async function loadPatientProfile(params: { orgId: string; studyId: string; subjectId: string }): Promise<PatientProfile> {
  return (await loadPatientProfileState(params)).profile
}

/** Otra persona estuvo escribiendo el mismo perfil y no se pudo aplicar el cambio. */
export class ProfileConflictError extends Error {
  constructor() {
    super('patient profile: concurrent update')
    this.name = 'ProfileConflictError'
  }
}

/** El sujeto no tiene fila de perfil: no hay dónde guardar. */
export class ProfileMissingError extends Error {
  constructor() {
    super('patient profile: missing row')
    this.name = 'ProfileMissingError'
  }
}

/**
 * Lo que hay guardado no se pudo leer como perfil (un dato mal formado, una versión
 * que este código no conoce, un texto sin el formato del cifrado o que no es JSON). No se aplica ningún cambio encima: tratarlo como un
 * perfil vacío y guardar pisaría los laboratorios, la medicación y las condiciones
 * que la fila todavía tiene. El mensaje no lleva ningún dato del perfil.
 */
export class ProfileUnreadableError extends Error {
  constructor() {
    super('patient profile: stored profile is not readable')
    this.name = 'ProfileUnreadableError'
  }
}

/** El cambio dejaría guardado algo que no es un perfil válido: no se escribe. */
export class ProfileInvalidError extends Error {
  constructor() {
    super('patient profile: refusing to store an invalid profile')
    this.name = 'ProfileInvalidError'
  }
}

const MAX_PROFILE_WRITE_ATTEMPTS = 5

/**
 * Única forma de escribir el perfil del sujeto. Lee, aplica `mutate` y escribe
 * solo si nadie cambió la fila en el medio; si la cambiaron, vuelve a leer y
 * aplica `mutate` sobre lo nuevo. Así dos confirmaciones simultáneas no se
 * pisan. `mutate` puede correr más de una vez: tiene que depender solo del
 * perfil que recibe.
 */
/**
 * `audit` arma el registro del cambio a partir del perfil que se va a guardar.
 * Es obligatorio: el perfil guarda datos clínicos del sujeto y todo cambio deja
 * registro, en la misma transacción que la escritura (R3). El registro lleva
 * conteos e identificadores, nunca valores del perfil.
 */
export async function updatePatientProfile(
  params: ProfileScope,
  mutate: (current: PatientProfile) => PatientProfile | Promise<PatientProfile>,
  audit: (next: PatientProfile) => AuditLogParams,
): Promise<PatientProfile> {
  for (let attempt = 0; attempt < MAX_PROFILE_WRITE_ATTEMPTS; attempt += 1) {
    const row = await db.query.patientProfiles.findFirst({
      where: and(
        eq(patientProfiles.organizationId, params.orgId),
        eq(patientProfiles.studyId, params.studyId),
        eq(patientProfiles.subjectId, params.subjectId),
      ),
    })
    if (!row) throw new ProfileMissingError()

    // Un perfil guardado que no valida no es un perfil vacío: se avisa y no se toca la fila.
    const read = readStoredProfile('write', params, row.profileEncrypted)
    if (!read.ok) {
      reportUndecodableProfile('write', params, read.reason)
      throw new ProfileUnreadableError()
    }
    const stored = patientProfileSchema.safeParse(read.value)
    if (!stored.success) {
      reportUnreadableProfile('write', params, stored.error.issues)
      throw new ProfileUnreadableError()
    }
    const next = await mutate(stored.data)
    // Y lo que se guarda tiene que poder leerse después: si no, el próximo en abrirlo lo vería vacío.
    if (!patientProfileSchema.safeParse(next).success) throw new ProfileInvalidError()
    const written = await db.transaction(async (tx) => {
      const rows = await tx
        .update(patientProfiles)
        .set({
          profileEncrypted: encryptProfileJson(next as Record<string, unknown>),
          ...labReviewMarker(next),
          updatedAt: nextVersion(row.updatedAt),
        })
        .where(whereProfileUnchanged(params, row.updatedAt))
        .returning({ subjectId: patientProfiles.subjectId })
      // Solo quien de verdad escribió deja registro: un intento que perdió la
      // carrera no cambió nada.
      if (rows.length > 0) await insertAuditLog(tx, audit(next))
      return rows.length > 0
    })
    if (written) return next
  }
  throw new ProfileConflictError()
}

export type ProfileProposalErrorCode = 'no_pending_proposal' | 'invalid_proposal_edit'

export class ProfileProposalError extends Error {
  constructor(readonly code: ProfileProposalErrorCode) {
    super(`profile proposal: ${code}`)
    this.name = 'ProfileProposalError'
  }
}

type ProposalScope = ProfileScope & { evolutionId: string; userId: string }

function proposalFactCount(facts: PendingProfileProposal['facts']): number {
  return (
    (facts.ageYears ? 1 : 0) +
    (facts.systolic || facts.diastolic ? 1 : 0) +
    facts.labs.length +
    facts.medications.length +
    facts.conditions.length
  )
}

function proposalAudit(params: ProposalScope, action: AuditLogParams['action'], metadata: Record<string, unknown>): AuditLogParams {
  return {
    action,
    orgId: params.orgId,
    studyId: params.studyId,
    userId: params.userId,
    resourceType: 'subject',
    resourceId: params.subjectId,
    metadata: { source: 'evolution_extraction', evolutionId: params.evolutionId, ...metadata },
  }
}

/**
 * Lee una evolución (reglas + modelo) y deja lo que encontró como **propuesta**.
 * No toca los datos del perfil: eso lo hace una persona al aceptarla (R6).
 * Devuelve cuántos datos propuso; 0 significa que no había nada que revisar.
 */
export async function proposeProfileFromEvolution(
  params: ProposalScope & { evolutionContent: string },
): Promise<{ factCount: number }> {
  // La extracción (que puede llamar a un modelo) se hace una sola vez, fuera del reintento.
  const heuristic = extractFactsFromEvolution(params.evolutionContent, params.evolutionId)
  const { text: redacted } = redactPhiForLlm(params.evolutionContent)
  const llm = await extractFactsWithLlm(params.orgId, params.studyId, redacted)
  const merged = mergeExtractions(heuristic, llm?.extraction ?? null)
  const proposal: PendingProfileProposal = {
    requiresHumanReview: true,
    evolutionId: params.evolutionId,
    extractedAt: new Date().toISOString(),
    facts: merged.facts,
    fieldConfidence: merged.fieldConfidence,
    // R6: con qué modelo se generó. `null` si el modelo no respondió y quedaron solo las reglas.
    generatedBy: llm?.generatedBy ?? null,
  }
  const factCount = proposalFactCount(proposal.facts)
  if (factCount === 0) return { factCount }

  await updatePatientProfile(
    params,
    (current) => ({
      ...current,
      pendingEvolutionProposals: [
        ...(current.pendingEvolutionProposals ?? []).filter((entry) => entry.evolutionId !== params.evolutionId),
        proposal,
      ],
    }),
    // El modelo también va al registro de auditoría: la propuesta se borra del perfil al aceptarla,
    // descartarla o retirarla, y el registro es lo que queda (R6). Es un nombre, no contenido clínico.
    () => proposalAudit(params, 'profile.proposal.create', { automated: true, humanConfirmed: false, factCount, generatedBy: proposal.generatedBy ?? null }),
  )
  return { factCount }
}

function takeProposal(current: PatientProfile, evolutionId: string): { proposal: PendingProfileProposal; rest: PendingProfileProposal[] } {
  const pending = current.pendingEvolutionProposals ?? []
  const proposal = pending.find((entry) => entry.evolutionId === evolutionId)
  if (!proposal) throw new ProfileProposalError('no_pending_proposal')
  return { proposal, rest: pending.filter((entry) => entry.evolutionId !== evolutionId) }
}

function withProposals(profile: PatientProfile, rest: PendingProfileProposal[]): PatientProfile {
  const { pendingEvolutionProposals: _removed, ...base } = profile
  return rest.length > 0 ? { ...base, pendingEvolutionProposals: rest } : base
}

/** Una persona acepta la propuesta: recién ahí sus datos pasan al perfil. */
export async function confirmProfileProposal(params: ProposalScope, edits?: ProposalEdits): Promise<PatientProfile> {
  let factCount = 0
  let editedCount = 0
  return updatePatientProfile(
    params,
    (current) => {
      const taken = takeProposal(current, params.evolutionId)
      const { rest } = taken
      let proposal = taken.proposal
      editedCount = 0
      if (edits && edits.medications.length > 0) {
        try {
          const applied = applyProposalEdits(proposal, edits)
          proposal = applied.proposal
          editedCount = applied.changed
        } catch (err) {
          if (err instanceof ProposalEditError) throw new ProfileProposalError('invalid_proposal_edit')
          throw err
        }
      }
      factCount = proposalFactCount(proposal.facts)
      const merged = mergeProfileWithExtraction(current, { facts: proposal.facts, fieldConfidence: proposal.fieldConfidence }, params.evolutionId)
      return withProposals(merged, rest)
    },
    // Solo cuántos nombres corrigió la persona, nunca el contenido clínico (queda en el perfil cifrado).
    () => proposalAudit(params, 'profile.update', { automated: false, humanConfirmed: true, factCount, ...(editedCount > 0 ? { editedByHuman: true, editedCount } : {}) }),
  )
}

/**
 * Retira la propuesta pendiente que salió de una evolución que se acaba de anular (D24), dentro
 * de la transacción de la anulación: si la evolución se registró en el sujeto equivocado, lo
 * que Alphi propuso a partir de ella no puede quedar esperando que alguien lo acepte.
 *
 * Devuelve si había una. Que no haya no es un error: la evolución pudo no dejar propuesta, o
 * alguien ya la aceptó o descartó. Lo ya aceptado no se deshace acá: Alphi no corrige el perfil
 * solo, lo avisa (docs/decisions/grabacion-en-sujeto-equivocado.md).
 *
 * Si el perfil guardado no se puede leer, tira: no se anula a ciegas, sin saber si quedó una
 * propuesta colgada.
 */
export async function retireProposalOfVoidedEvolution(tx: DbTransaction, params: ProposalScope): Promise<boolean> {
  const [row] = await tx
    .select({ profileEncrypted: patientProfiles.profileEncrypted, updatedAt: patientProfiles.updatedAt })
    .from(patientProfiles)
    .where(and(eq(patientProfiles.organizationId, params.orgId), eq(patientProfiles.studyId, params.studyId), eq(patientProfiles.subjectId, params.subjectId)))
    .for('update')
  if (!row) return false

  const read = readStoredProfile('write', params, row.profileEncrypted)
  if (!read.ok) {
    reportUndecodableProfile('write', params, read.reason)
    throw new ProfileUnreadableError()
  }
  const stored = patientProfileSchema.safeParse(read.value)
  if (!stored.success) {
    reportUnreadableProfile('write', params, stored.error.issues)
    throw new ProfileUnreadableError()
  }

  const pending = stored.data.pendingEvolutionProposals ?? []
  if (!pending.some((entry) => entry.evolutionId === params.evolutionId)) return false
  const next = withProposals(stored.data, pending.filter((entry) => entry.evolutionId !== params.evolutionId))

  const rows = await tx
    .update(patientProfiles)
    .set({
      profileEncrypted: encryptProfileJson(next as Record<string, unknown>),
      ...labReviewMarker(next),
      updatedAt: nextVersion(row.updatedAt),
    })
    .where(whereProfileUnchanged(params, row.updatedAt))
    .returning({ subjectId: patientProfiles.subjectId })
  // Con la fila bloqueada nadie más pudo escribirla; si igual no se escribió, no se sigue.
  if (rows.length === 0) throw new ProfileConflictError()
  await insertAuditLog(tx, proposalAudit(params, 'profile.proposal.reject', { humanConfirmed: false, reason: 'evolution_voided' }))
  return true
}

/** Una persona descarta la propuesta: el perfil queda como estaba. */
export async function rejectProfileProposal(params: ProposalScope): Promise<PatientProfile> {
  return updatePatientProfile(
    params,
    (current) => withProposals(current, takeProposal(current, params.evolutionId).rest),
    () => proposalAudit(params, 'profile.proposal.reject', { humanConfirmed: false }),
  )
}
