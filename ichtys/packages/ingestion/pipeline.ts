import { and, eq, lt } from 'drizzle-orm'
import { z } from 'zod'
import {
  auditLogs,
  chunks,
  db,
  documents,
  documentVersions,
  pages,
  type Document,
  type DocumentVersion,
} from '@ichtys/db'
import { openStoredBlob } from './blob-read'
import { canReuseEmbeddedChunks } from './chunk-reuse'
import { chunkPages } from './chunker'
import { EmbeddingIndexingError, indexDocumentVersionChunks } from './indexer'
import { parsePdf, PdfParseError } from './parser'
import { extractStudySpec, getExtractionModelId, getSpecExtractionProvider } from './spec-extractor'
import {
  getApprovedSpecExamples,
  getLatestMeaningfulStudySpec,
  isMeaningfulSpec,
  saveStudySpec,
} from './spec-store'
import { warningCodeSummary } from './spec-normalizer'
import { reextractStudySpec } from './reextract-spec'
import { getOrgLlmApiKeys } from '@ichtys/db'
import { emptyStudySpec, mergeSoaVisits, studySpecSchema, type StudySpec } from './study-spec'

/**
 * pipeline.ts - ingestion orchestrator.
 *
 * The HTTP layer validates Clerk auth and object access. This internal pipeline
 * receives a safe context so a future worker can run without depending on
 * request-local auth().
 */

export const runIngestionInput = z.object({
  userId: z.string().min(1),
  orgId: z.string().uuid(),
  studyId: z.string().uuid(),
  documentId: z.string().uuid(),
  documentVersionId: z.string().uuid(),
})

export type RunIngestionInput = z.infer<typeof runIngestionInput>

export type IngestionStatus = 'processing' | 'ready' | 'error'

export interface IngestionResult {
  documentId: string
  documentVersionId: string
  pageCount: number
  chunkCount: number
  embeddedChunkCount: number
  status: IngestionStatus
  errorMessage?: IngestionErrorCode
}

export type IngestionErrorCode =
  | 'blob_download_failed'
  | 'embedding_config_missing'
  | 'embedding_dimension_mismatch'
  | 'embedding_internal_error'
  | 'embedding_provider_error'
  | 'embedding_rate_limited'
  | 'pdf_text_extraction_failed'
  | 'pdf_contains_no_extractable_text'
  | 'pdf_complexity_limit'
  | 'spec_extraction_failed'
  | 'ingestion_internal_error'

class IngestionPipelineError extends Error {
  constructor(
    readonly code: IngestionErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'IngestionPipelineError'
  }
}

interface LoadedDocumentVersion {
  document: Document
  documentVersion: DocumentVersion
}

async function loadAuthorizedDocumentVersion(
  input: RunIngestionInput,
): Promise<LoadedDocumentVersion> {
  const documentVersion = await db.query.documentVersions.findFirst({
    where: and(
      eq(documentVersions.id, input.documentVersionId),
      eq(documentVersions.documentId, input.documentId),
      eq(documentVersions.organizationId, input.orgId),
      eq(documentVersions.studyId, input.studyId),
    ),
  })

  if (!documentVersion) {
    throw new IngestionPipelineError(
      'ingestion_internal_error',
      'Document version is outside the authorized ingestion context',
    )
  }

  const document = await db.query.documents.findFirst({
    where: and(
      eq(documents.id, input.documentId),
      eq(documents.organizationId, input.orgId),
      eq(documents.studyId, input.studyId),
    ),
  })

  if (!document) {
    throw new IngestionPipelineError(
      'ingestion_internal_error',
      'Document is outside the authorized ingestion context',
    )
  }

  return { document, documentVersion }
}

async function readStream(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader()
  const chunksRead: Uint8Array[] = []
  let totalLength = 0
  let done = false

  try {
    while (!done) {
      const result = await reader.read()
      done = result.done
      if (!result.done) {
        chunksRead.push(result.value)
        totalLength += result.value.byteLength
      }
    }
  } finally {
    reader.releaseLock()
  }

  const buffer = new Uint8Array(totalLength)
  let offset = 0
  for (const chunk of chunksRead) {
    buffer.set(chunk, offset)
    offset += chunk.byteLength
  }

  return buffer
}

async function downloadBlob(blobUrl: string): Promise<Uint8Array> {
  // Dev mock: blobUrl is file:// pointing to local filesystem.
  if (blobUrl.startsWith('file://')) {
    try {
      const { readFile } = await import('node:fs/promises')
      const localPath = blobUrl.replace('file://', '')
      console.log(`[DEV-MOCK Blob] Reading from local path: ${localPath}`)
      return await readFile(localPath)
    } catch {
      console.warn('[DEV-MOCK Blob] Local read failed', { code: 'blob_download_failed' })
      throw new IngestionPipelineError('blob_download_failed', 'Dev blob not found on local filesystem')
    }
  }

  try {
    const { stream } = await openStoredBlob(blobUrl)
    return await readStream(stream)
  } catch {
    console.warn('[ingestion] stored blob read failed', { code: 'blob_download_failed' })
    throw new IngestionPipelineError('blob_download_failed', 'Failed to read stored blob')
  }
}

function sanitizeIngestionError(err: unknown): IngestionErrorCode {
  if (err instanceof IngestionPipelineError) return err.code
  if (err instanceof EmbeddingIndexingError) return err.code
  if (err instanceof PdfParseError) return err.code
  return 'ingestion_internal_error'
}

function safeErrorMetadata(error: unknown): string {
  const value = error && typeof error === 'object' ? error as Record<string, unknown> : {}
  const safeToken = (candidate: unknown): string | null =>
    typeof candidate === 'string' && /^[a-zA-Z0-9_.-]{1,64}$/.test(candidate) ? candidate : null
  const name = safeToken(value.name) ?? 'UnknownError'
  const code = safeToken(value.code) ?? 'unknown'
  const status = typeof value.status === 'number' && Number.isFinite(value.status) ? value.status : 'n/a'
  return `name=${name} status=${status} code=${code}`
}

async function markProcessing(input: RunIngestionInput): Promise<void> {
  await db
    .update(documentVersions)
    .set({ status: 'processing', errorMessage: null })
    .where(
      and(
        eq(documentVersions.id, input.documentVersionId),
        eq(documentVersions.organizationId, input.orgId),
        eq(documentVersions.studyId, input.studyId),
      ),
    )

  await db.insert(auditLogs).values({
    organizationId: input.orgId,
    studyId: input.studyId,
    userId: input.userId,
    action: 'ingestion.started',
    resourceType: 'document_version',
    resourceId: input.documentVersionId,
    metadata: { documentId: input.documentId },
  })
}

async function markError(input: RunIngestionInput, errorMessage: IngestionErrorCode): Promise<void> {
  await db
    .update(documentVersions)
    .set({ status: 'error', errorMessage })
    .where(
      and(
        eq(documentVersions.id, input.documentVersionId),
        eq(documentVersions.organizationId, input.orgId),
        eq(documentVersions.studyId, input.studyId),
      ),
    )

  await db.insert(auditLogs).values({
    organizationId: input.orgId,
    studyId: input.studyId,
    userId: input.userId,
    action: 'ingestion.failed',
    resourceType: 'document_version',
    resourceId: input.documentVersionId,
    metadata: { documentId: input.documentId, errorMessage },
  })
}

/**
 * Runs ingestion for one document version.
 */
// maxDuration de /api/ingestion/run = 300s. Topes (desde el inicio del trabajo) para no morir a medias.
const JOB_SPEC_DEADLINE_MS = 265_000
const JOB_REEXTRACT_DEADLINE_MS = 200_000

export function shouldExtractStudySpec(documentType: Document['documentType']): boolean {
  return documentType === 'protocol' || documentType === 'soa'
}

type ParsedPages = Awaited<ReturnType<typeof parsePdf>>['pages']
type ExtractedSpec = Awaited<ReturnType<typeof extractStudySpec>>

/**
 * Lanza la extracción del spec (llamada al LLM). Nunca rechaza: un fallo del spec no falla
 * la ingesta; el estado del fallo se persiste en study_specs para habilitar un reintento.
 */
function startSpecExtraction(
  specPages: ParsedPages,
  protocolPdf: Uint8Array,
  input: RunIngestionInput,
  documentType: Document['documentType'],
): Promise<{ extracted: ExtractedSpec | null; ms: number }> {
  const startedAt = Date.now()
  return (async () => {
    try {
      const fewShotExamples = await getApprovedSpecExamples({
        orgId: input.orgId,
        limit: 3,
      }).catch(err => {
        console.warn(`[spec-extractor] Could not load few-shot examples ${safeErrorMetadata(err)}`)
        return []
      })

      const orgLlmKeys = await getOrgLlmApiKeys(input.orgId).catch(() => ({}))

      const extracted = await extractStudySpec(specPages, fewShotExamples, {
        llmProviderPreference: getSpecExtractionProvider(),
        llmApiKeys: orgLlmKeys,
        orgId: input.orgId,
        studyId: input.studyId,
        userId: input.userId,
        protocolPdf,
        visitsOnly: documentType === 'soa',
      })
      return { extracted, ms: Date.now() - startedAt }
    } catch (err) {
      console.error(
        `[spec-extractor] FAILED for documentVersionId=${input.documentVersionId} ${safeErrorMetadata(err)}`,
      )
      return { extracted: null, ms: Date.now() - startedAt }
    }
  })()
}

/** Guarda el spec extraído como borrador y, si resultó parcial, reintenta la extracción. */
async function persistSpecDraft(
  extracted: ExtractedSpec,
  input: RunIngestionInput,
  options: { allowReextract: boolean; documentType: Document['documentType'] },
): Promise<void> {
  try {
    const { spec, warnings, extractionModel, detectedLanguage } = extracted
    const previousMeaningful = options.documentType === 'soa'
      ? await getLatestMeaningfulStudySpec({ orgId: input.orgId, studyId: input.studyId })
      : null
    const previousSpec = previousMeaningful ? studySpecSchema.parse(previousMeaningful.spec) : null
    const specToSave = options.documentType === 'soa'
      ? { ...mergeSoaVisits(previousSpec, spec.visits, input.documentVersionId, spec.groupOutcomes?.visits), extractionWarnings: warnings }
      : { ...spec, extractionWarnings: warnings }
    const specDocumentVersionId = options.documentType === 'soa'
      ? previousMeaningful?.documentVersionId ?? input.documentVersionId
      : input.documentVersionId

    if (warnings.length > 0) {
      // G4-S1 (vuelta 5): conteos y códigos, nunca contenido — las
      // advertencias enteras viven en extractionWarnings (DB/pantalla), no
      // en los logs de Vercel.
      console.warn(
        `[spec-extractor] ${warnings.length} warnings para documentVersionId=${input.documentVersionId} ` +
          `(${warningCodeSummary(warnings)})`,
      )
    }
    if (detectedLanguage) {
      console.log(`[spec-extractor] detected language: ${detectedLanguage}`)
    }

    const { id, version } = await saveStudySpec({
      orgId: input.orgId,
      studyId: input.studyId,
      documentVersionId: specDocumentVersionId,
      spec: specToSave,
      extractionModel,
    })
    console.log(`[spec-extractor] saved draft spec id=${id} version=${version}`)

    if (!isMeaningfulSpec(specToSave) && options.allowReextract) {
      console.warn(
        `[spec-extractor] partial spec v${version} for documentVersionId=${input.documentVersionId}, auto re-extracting…`,
      )
      try {
        const retry = await reextractStudySpec({
          orgId: input.orgId,
          studyId: input.studyId,
          documentVersionId: input.documentVersionId,
          userId: input.userId,
        })
        console.log(`[spec-extractor] auto re-extract ok v${retry.version} richness=${retry.richness}`)
      } catch (retryErr) {
        console.error(`[spec-extractor] auto re-extract failed ${safeErrorMetadata(retryErr)}`)
        throw new IngestionPipelineError('spec_extraction_failed', 'La extracción del spec no produjo contenido útil')
      }
    } else if (!isMeaningfulSpec(specToSave)) {
      throw new IngestionPipelineError('spec_extraction_failed', 'La extracción del spec no produjo contenido útil')
    }
  } catch (err) {
    console.error(
      `[spec-extractor] FAILED for documentVersionId=${input.documentVersionId} ${safeErrorMetadata(err)}`,
    )
    throw err instanceof IngestionPipelineError
      ? err
      : new IngestionPipelineError('spec_extraction_failed', 'No se pudo guardar el spec extraído')
  }
}

/** Guarda un registro visible de fallo sin convertir un documento ya indexado en error. */
async function persistSpecFailure(
  input: RunIngestionInput,
  warnings: string[],
  documentType: Document['documentType'],
): Promise<void> {
  try {
    const previousMeaningful = documentType === 'soa'
      ? await getLatestMeaningfulStudySpec({ orgId: input.orgId, studyId: input.studyId })
      : null
    const previousSpec = previousMeaningful
      ? studySpecSchema.parse(previousMeaningful.spec)
      : emptyStudySpec()
    const failedSpec: StudySpec = documentType === 'soa'
      ? { ...previousSpec, extractionFailed: true, extractionWarnings: [...new Set(warnings)] }
      : { ...emptyStudySpec(), extractionFailed: true, extractionWarnings: [...new Set(warnings)] }
    await saveStudySpec({
      orgId: input.orgId,
      studyId: input.studyId,
      documentVersionId: input.documentVersionId,
      spec: failedSpec,
      extractionModel: getExtractionModelId(),
    })
  } catch {
    // No exponer el error del proveedor ni texto potencialmente sensible en logs.
    console.error(`[spec-extractor] failure record could not be saved documentVersionId=${input.documentVersionId}`)
  }
}

export async function runIngestion(input: RunIngestionInput): Promise<IngestionResult> {
  const parsedInput = runIngestionInput.parse(input)
  const { document, documentVersion } = await loadAuthorizedDocumentVersion(parsedInput)

  await markProcessing(parsedInput)

  const startedAt = Date.now()
  const timings: Record<string, number> = {}
  let lapStart = startedAt
  const lap = (name: string): void => {
    const now = Date.now()
    timings[name] = now - lapStart
    lapStart = now
  }

  try {
    const pdfData = await downloadBlob(documentVersion.blobUrl)
    lap('downloadMs')
    const parsedDocument = await parsePdf(pdfData)
    lap('parseMs')
    const contentChunks = chunkPages(parsedDocument.pages)
    lap('chunkMs')

    if (contentChunks.length === 0) {
      throw new IngestionPipelineError(
        'pdf_contains_no_extractable_text',
        'PDF produced no ingestible chunks',
      )
    }

    // Reintento del mismo documento: si los fragmentos ya están guardados y embebidos con
    // el mismo modelo, se conservan y solo se calcula lo que falta.
    const reuseChunks = await canReuseEmbeddedChunks(
      {
        orgId: parsedInput.orgId,
        studyId: parsedInput.studyId,
        documentId: parsedInput.documentId,
        documentVersionId: parsedInput.documentVersionId,
      },
      contentChunks,
    )

    if (!reuseChunks) {
      await db.transaction(async (tx) => {
        await tx
          .delete(chunks)
          .where(
            and(
              eq(chunks.documentVersionId, parsedInput.documentVersionId),
              eq(chunks.organizationId, parsedInput.orgId),
              eq(chunks.studyId, parsedInput.studyId),
            ),
          )

        await tx
          .delete(pages)
          .where(
            and(
              eq(pages.documentVersionId, parsedInput.documentVersionId),
              eq(pages.organizationId, parsedInput.orgId),
              eq(pages.studyId, parsedInput.studyId),
            ),
          )

        await tx.insert(pages).values(
          parsedDocument.pages.map((page) => ({
            documentVersionId: parsedInput.documentVersionId,
            organizationId: parsedInput.orgId,
            studyId: parsedInput.studyId,
            pageNumber: page.pageNumber,
            rawText: page.rawText,
          })),
        )

        await tx.insert(chunks).values(
          contentChunks.map((chunk) => ({
            documentId: parsedInput.documentId,
            documentVersionId: parsedInput.documentVersionId,
            organizationId: parsedInput.orgId,
            studyId: parsedInput.studyId,
            documentType: document.documentType,
            pageStart: chunk.pageStart,
            pageEnd: chunk.pageEnd,
            sectionTitle: chunk.sectionTitle,
            content: chunk.content,
            tokenCount: chunk.tokenCount,
          })),
        )
      })
    }
    lap('dbMs')

    // La extracción del spec (LLM) y los embeddings son independientes: ambos dependen solo
    // del texto ya leído. Se lanzan juntos y se espera a los dos. El spec solo se GUARDA si
    // los embeddings terminaron bien (no queda un borrador de un documento fallido).
    const specExtraction =
      shouldExtractStudySpec(document.documentType)
        ? startSpecExtraction(parsedDocument.pages, pdfData, parsedInput, document.documentType)
        : null

    const indexingResult = await indexDocumentVersionChunks(parsedInput, { startedAt })
    lap('embedMs')

    // AWAITED: fire-and-forget no funciona en Lambda (el runtime se congela cuando se envía
    // la respuesta HTTP y mata las llamadas pendientes).
    if (specExtraction) {
      // La espera del spec tiene tope: la función de Vercel muere a los 300s y el documento
      // quedaría 'processing'. Si el spec no llega a tiempo se omite (se puede re-extraer a mano).
      const remainingMs = startedAt + JOB_SPEC_DEADLINE_MS - Date.now()
      let deadlineTimer: ReturnType<typeof setTimeout> | undefined
      const settled = await Promise.race([
        specExtraction,
        new Promise<'timeout'>((resolve) => {
          deadlineTimer = setTimeout(() => resolve('timeout'), Math.max(0, remainingMs))
        }),
      ]).finally(() => clearTimeout(deadlineTimer))
      if (settled === 'timeout') {
        console.warn(
          `[spec-extractor] skipped: not ready before the job deadline documentVersionId=${parsedInput.documentVersionId}`,
        )
        await persistSpecFailure(
          parsedInput,
          ['La extracción excedió el tiempo disponible; se puede reintentar.'],
          document.documentType,
        )
      } else {
        timings.specExtractMs = settled.ms
        lap('specWaitMs')
        if (!settled.extracted) {
          await persistSpecFailure(
            parsedInput,
            ['La extracción del spec falló; se puede reintentar.'],
            document.documentType,
          )
        } else if (document.documentType === 'soa' && settled.extracted.spec.visits.length === 0) {
          await persistSpecFailure(
            parsedInput,
            [...settled.extracted.warnings, 'La guía SoA no produjo visitas utilizables; se puede reintentar.'],
            document.documentType,
          )
        } else {
          try {
            await persistSpecDraft(settled.extracted, parsedInput, {
              allowReextract:
                document.documentType === 'protocol' && Date.now() < startedAt + JOB_REEXTRACT_DEADLINE_MS,
              documentType: document.documentType,
            })
          } catch {
            await persistSpecFailure(parsedInput, [
              ...settled.extracted.warnings,
              'No se pudo guardar un spec utilizable; se puede reintentar la extracción.',
            ], document.documentType)
          }
        }
        lap('specSaveMs')
      }
    }

    await db.transaction(async (tx) => {
      await tx
        .update(documentVersions)
        .set({
          status: 'ready',
          pageCount: parsedDocument.pageCount,
          errorMessage: null,
        })
        .where(
          and(
            eq(documentVersions.id, parsedInput.documentVersionId),
            eq(documentVersions.organizationId, parsedInput.orgId),
            eq(documentVersions.studyId, parsedInput.studyId),
          ),
        )

      await tx.insert(auditLogs).values({
        organizationId: parsedInput.orgId,
        studyId: parsedInput.studyId,
        userId: parsedInput.userId,
        action: 'ingestion.completed',
        resourceType: 'document_version',
        resourceId: parsedInput.documentVersionId,
        metadata: {
          documentId: parsedInput.documentId,
          pageCount: parsedDocument.pageCount,
          chunkCount: contentChunks.length,
          embeddedChunkCount: indexingResult.embeddedChunkCount,
        },
      })
    })

    timings.totalMs = Date.now() - startedAt
    console.log(
      `[ingestion] timings documentVersionId=${parsedInput.documentVersionId} pages=${parsedDocument.pageCount} chunks=${contentChunks.length} reusedChunks=${reuseChunks} newlyEmbedded=${indexingResult.embeddedChunkCount} ${JSON.stringify(timings)}`,
    )

    return {
      documentId: parsedInput.documentId,
      documentVersionId: parsedInput.documentVersionId,
      pageCount: parsedDocument.pageCount,
      chunkCount: contentChunks.length,
      embeddedChunkCount: indexingResult.embeddedChunkCount,
      status: 'ready',
    }
  } catch (err) {
    const errorMessage = sanitizeIngestionError(err)
    console.error('[ingestion] FAILED', {
      documentVersionId: parsedInput.documentVersionId,
      code: errorMessage,
    })
    await markError(parsedInput, errorMessage)

    return {
      documentId: parsedInput.documentId,
      documentVersionId: parsedInput.documentVersionId,
      pageCount: 0,
      chunkCount: 0,
      embeddedChunkCount: 0,
      status: 'error',
      errorMessage,
    }
  }
}

/**
 * Detecta y recupera document versions atascadas en status='processing'.
 *
 * Una versión se considera "atascada" cuando lleva más de thresholdMinutes
 * en processing sin actualizarse. Esto ocurre si el worker crasheó, el
 * Lambda se congeló, o hubo un error de red durante la ingestion.
 *
 * Seguro de llamar periódicamente desde un job scheduler o health-check.
 * Idempotente: si no hay docs atascados, no hace nada.
 *
 * @returns Número de versiones recuperadas.
 */
export async function checkAndRecoverStuckDocs(
  thresholdMinutes = 60,
): Promise<number> {
  const cutoff = new Date(Date.now() - thresholdMinutes * 60 * 1000)

  const updated = await db
    .update(documentVersions)
    .set({
      status: 'error',
      errorMessage: 'stuck_timeout',
    })
    .where(
      and(
        eq(documentVersions.status, 'processing'),
        lt(documentVersions.createdAt, cutoff),
      ),
    )
    .returning({ id: documentVersions.id })

  if (updated.length > 0) {
    console.warn(
      `[pipeline] checkAndRecoverStuckDocs: marked ${updated.length} stuck doc(s) as error/stuck_timeout`,
      updated.map((u) => u.id),
    )
  }

  return updated.length
}

export { parsePdf } from './parser'
export { chunkPages } from './chunker'
export { embedBatch, embedQuery } from './embedder'
export { indexDocumentVersionChunks } from './indexer'
export { extractStudySpec } from './spec-extractor'
export {
  saveStudySpec,
  getLatestStudySpec,
  getLatestSpecAttempt,
  specRichness,
  isMeaningfulSpec,
} from './spec-store'
export { reextractStudySpec, getProtocolDocumentVersionId } from './reextract-spec'
export { studySpecSchema } from './study-spec'
export type { StudySpec, EligibilityCriterion, StudyEndpoint, StudyVisit } from './study-spec'
// Regla estructurada por procedimiento (B2 de Visitas): constantes, schema y tipos.
export {
  MAX_SPEC_AGE_YEARS,
  MAX_SPEC_PROCEDURE_ARMS,
  MAX_SPEC_VISIT_LABEL_CHARS,
  procedureRuleSchema,
  procedureSexValues,
} from './study-spec'
export type { ProcedureRule, ProcedureSexValue } from './study-spec'
