import OpenAI from 'openai'
import { EMBEDDING_DIMENSIONS, recordUsage } from '@ichtys/db'
import { assertEmbeddingEgressAllowed, getSelfHostedEmbeddingConfig } from '@ichtys/llm'
import {
  formatEmbeddingInput,
  getEmbeddingApiKey,
  getEmbeddingBaseUrl,
  getEmbeddingModel,
  OPENAI_EMBEDDING_MODEL,
  resolveEmbeddingProvider,
} from './embedding-config'

/**
 * embedder.ts - batch embedding generation.
 *
 * - Org override: openAiApiKey → OpenAI text-embedding-3-small (1536 dims).
 * - Default: Groq nomic-embed-text-v1_5 si GROQ_API_KEY, si no OpenAI env.
 * - Vectores Groq (768) se rellenan con ceros hasta 1536 (coseno preservado).
 * - Servidor propio (`selfhosted`): el operador declara el largo (p. ej. 1024); solo ese largo exacto se
 *   acepta y se rellena con ceros hasta 1536.
 */

/** El SDK exige una clave no vacía; un servidor propio puede no pedir ninguna. */
const SELF_HOSTED_PLACEHOLDER_KEY = 'self-hosted-no-key'

export const EMBEDDING_MODEL = getEmbeddingModel()
export const DEFAULT_EMBEDDING_BATCH_SIZE = 64

export type EmbeddingErrorCode =
  | 'embedding_config_missing'
  | 'embedding_provider_error'
  | 'embedding_dimension_mismatch'
  | 'embedding_rate_limited'

export class EmbeddingError extends Error {
  constructor(
    readonly code: EmbeddingErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'EmbeddingError'
  }
}

export interface EmbeddingResult {
  embedding: number[]
  tokenCount: number
}

interface ProviderEmbedding {
  embedding: number[] | string
  index?: number
}

interface ProviderEmbeddingResponse {
  data: ProviderEmbedding[]
}

export interface EmbeddingClient {
  createEmbeddings(input: {
    model: string
    input: string[]
    dimensions?: number
    encoding_format?: 'float'
  }): Promise<ProviderEmbeddingResponse>
}

export interface EmbedBatchOptions {
  batchSize?: number
  /**
   * Inicio (Date.now()) del trabajo completo. El presupuesto de reintentos por 429 se mide
   * desde acá, de modo que varias llamadas del mismo trabajo comparten un único plazo.
   */
  startedAt?: number
  client?: EmbeddingClient
  /** Key OpenAI de la org (Ajustes). Si se pasa, ignora Groq y usa text-embedding-3-small. */
  openAiApiKey?: string
  /** Prefijo Nomic para Groq; por defecto search_document en batch. */
  task?: 'document' | 'query'
  /** Contexto para medición de consumo (usage_events). Sin orgId no se registra nada. */
  orgId?: string
  studyId?: string | null
  userId?: string | null
}

let defaultClient: EmbeddingClient | null = null

function createOpenAiClient(apiKey: string, baseURL?: string, provider?: string): EmbeddingClient {
  const openai = new OpenAI({
    apiKey,
    baseURL,
    timeout: 20_000,
    maxRetries: 1,
  })
  // Google: pedir 1536 dims (matryoshka) y 'float' explícito: el SDK usa base64 por defecto.
  // Servidor propio: 'float' explícito (parseEmbeddingVector no lee base64) y sin `dimensions`:
  // el largo lo fija el modelo y se declara en SELF_HOSTED_EMBEDDING_DIMENSIONS.
  const extra = provider === 'google'
    ? { dimensions: EMBEDDING_DIMENSIONS, encoding_format: 'float' as const }
    : provider === 'selfhosted'
      ? { encoding_format: 'float' as const }
      : {}
  return {
    createEmbeddings: (input) => openai.embeddings.create({ ...input, ...extra }),
  }
}

function parseEmbeddingVector(raw: number[] | string): number[] {
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown
      if (Array.isArray(parsed) && parsed.every((v) => typeof v === 'number')) {
        return parsed
      }
    } catch {
      // fall through
    }
  }
  throw new EmbeddingError('embedding_provider_error', 'Embedding provider returned an invalid vector')
}

/** Largo declarado por el operador para el servidor propio; `null` si el proveedor activo es otro. */
function selfHostedVectorDimensions(): number | null {
  if (resolveEmbeddingProvider() !== 'selfhosted') return null
  return getSelfHostedEmbeddingConfig()?.dimensions ?? null
}

function padEmbeddingToSchema(embedding: readonly number[]): number[] {
  if (embedding.length === EMBEDDING_DIMENSIONS) return [...embedding]
  // Servidor propio: solo el largo que el operador declaró, sin generalizar a «cualquier largo menor».
  const declared = selfHostedVectorDimensions()
  if (declared !== null) {
    if (embedding.length === declared) return [...embedding, ...Array(EMBEDDING_DIMENSIONS - declared).fill(0)]
  } else if (embedding.length === 768) {
    return [...embedding, ...Array(EMBEDDING_DIMENSIONS - 768).fill(0)]
  }
  throw new EmbeddingError(
    'embedding_dimension_mismatch',
    'Embedding provider returned an unexpected vector dimension',
  )
}

function getDefaultClient(explicitOpenAiKey?: string): EmbeddingClient {
  // Los vectores llevan el texto de documentos y preguntas: misma política que el modelo de
  // lenguaje. Va antes de las dos ramas (clave de la organización y clave de la instalación).
  assertEmbeddingEgressAllowed(explicitOpenAiKey ? 'openai' : resolveEmbeddingProvider())
  if (explicitOpenAiKey) {
    return createOpenAiClient(explicitOpenAiKey)
  }

  if (resolveEmbeddingProvider() === 'selfhosted') {
    // Sin caché: la dirección sale siempre del entorno vigente. No pide clave; si falta la
    // configuración completa, falla cerrado y no se manda nada.
    const cfg = getSelfHostedEmbeddingConfig()
    if (!cfg) throw new EmbeddingError('embedding_config_missing', 'SELF_HOSTED_EMBEDDING_* is not configured')
    return createOpenAiClient(cfg.apiKey ?? SELF_HOSTED_PLACEHOLDER_KEY, cfg.baseUrl, 'selfhosted')
  }

  if (!defaultClient) {
    const apiKey = getEmbeddingApiKey()
    if (!apiKey) {
      const provider = resolveEmbeddingProvider()
      const envVar = provider === 'groq'
        ? 'GROQ_API_KEY'
        : provider === 'google'
          ? 'GOOGLE_GENERATIVE_AI_API_KEY'
          : 'OPENAI_API_KEY'
      throw new EmbeddingError('embedding_config_missing', `${envVar} is not configured`)
    }

    defaultClient = createOpenAiClient(apiKey, getEmbeddingBaseUrl(), resolveEmbeddingProvider())
  }

  return defaultClient
}

function getBatchSize(options: EmbedBatchOptions): number {
  const envValue = Number.parseInt(process.env.EMBEDDING_BATCH_SIZE ?? '', 10)
  const configured = options.batchSize ?? (Number.isFinite(envValue) ? envValue : DEFAULT_EMBEDDING_BATCH_SIZE)
  return Math.max(1, Math.min(configured, 128))
}

/** Tamaño de lote efectivo (env EMBEDDING_BATCH_SIZE o el default), para quien persiste por lote. */
export function resolveEmbeddingBatchSize(): number {
  return getBatchSize({})
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

function statusFromError(err: unknown): number | null {
  if (typeof err !== 'object' || err === null) return null
  if (!('status' in err)) return null

  const status = err.status
  return typeof status === 'number' ? status : null
}

const MAX_RATE_LIMIT_RETRIES = 8
// maxDuration de /api/ingestion/run es 300s. El presupuesto se mide desde el INICIO del trabajo
// (startedAt lo fija el pipeline), así que ya incluye descarga, lectura y base de datos.
const RATE_LIMIT_BUDGET_MS = 240_000
// Un intento puede tardar hasta timeout (20s) x (1 + maxRetries): se reserva ese margen.
const REQUEST_TIME_MARGIN_MS = 40_000
const MAX_RETRY_WAIT_MS = 60_000

function retryWaitMs(err: unknown, attempt: number): number {
  const configured = Number.parseInt(process.env.EMBEDDING_RETRY_BASE_MS ?? '', 10)
  const baseMs = Number.isFinite(configured) && configured >= 0 ? configured : 10_000
  const headers = typeof err === 'object' && err !== null && 'headers' in err
    ? (err.headers as Record<string, string | undefined> | null | undefined)
    : undefined
  const retryAfterSeconds = Number.parseFloat(headers?.['retry-after'] ?? '')
  if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0) {
    return Math.min(retryAfterSeconds * 1000, MAX_RETRY_WAIT_MS)
  }
  return Math.min(baseMs * 2 ** attempt, MAX_RETRY_WAIT_MS)
}

// Diagnóstico solo en logs del servidor. Nunca se loguea el mensaje del proveedor:
// podría repetir texto del documento (potencial PHI). Solo estado HTTP, código y tipo.
function logProviderFailure(err: unknown): void {
  const field = (name: 'code' | 'type'): string => {
    if (typeof err !== 'object' || err === null || !(name in err)) return 'n/a'
    const value = (err as Record<string, unknown>)[name]
    return typeof value === 'string' ? value.slice(0, 60) : 'n/a'
  }
  console.warn(
    `[embedder] provider failure status=${statusFromError(err) ?? 'n/a'} code=${field('code')} type=${field('type')}`,
  )
}

async function createWithBackoff(
  client: EmbeddingClient,
  input: Parameters<EmbeddingClient['createEmbeddings']>[0],
  startedAt: number,
): Promise<ProviderEmbeddingResponse> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await client.createEmbeddings(input)
    } catch (err) {
      logProviderFailure(err)
      const waitMs = retryWaitMs(err, attempt)
      const canRetry =
        statusFromError(err) === 429 &&
        attempt < MAX_RATE_LIMIT_RETRIES &&
        Date.now() - startedAt + waitMs + REQUEST_TIME_MARGIN_MS <= RATE_LIMIT_BUDGET_MS
      if (!canRetry) throw err
      await new Promise((resolve) => setTimeout(resolve, waitMs))
    }
  }
}

function sanitizeEmbeddingError(err: unknown): EmbeddingError {
  if (err instanceof EmbeddingError) return err
  if (statusFromError(err) === 429) {
    return new EmbeddingError('embedding_rate_limited', 'Embedding provider rate limited the request')
  }

  return new EmbeddingError('embedding_provider_error', 'Embedding provider request failed')
}

function orderedEmbeddings(data: readonly ProviderEmbedding[], expectedLength: number): ProviderEmbedding[] {
  const withIndexes = data.every((item) => typeof item.index === 'number')
  const ordered = withIndexes
    ? [...data].sort((left, right) => (left.index ?? 0) - (right.index ?? 0))
    : [...data]

  if (ordered.length !== expectedLength) {
    throw new EmbeddingError(
      'embedding_provider_error',
      'Embedding provider returned a different number of embeddings than requested',
    )
  }

  return ordered
}

function validateEmbeddingDimensions(embedding: readonly number[]): void {
  if (embedding.length !== EMBEDDING_DIMENSIONS) {
    throw new EmbeddingError(
      'embedding_dimension_mismatch',
      'Embedding provider returned an unexpected vector dimension',
    )
  }
}

/**
 * Una clave OpenAI explícita (la que la organización cargó en Ajustes) solo aplica si el
 * proveedor de embeddings activo ES OpenAI. Si no, forzaría text-embedding-3-small para las
 * consultas mientras los documentos se indexaron con otro modelo (p. ej. Gemini): las
 * dimensiones coinciden (1536), no hay error y la búsqueda devuelve basura sin avisar.
 */
function effectiveOpenAiKey(options: EmbedBatchOptions): string | undefined {
  return resolveEmbeddingProvider() === 'openai' ? options.openAiApiKey : undefined
}

function resolveModel(options: EmbedBatchOptions): string {
  if (options.client) return EMBEDDING_MODEL
  if (effectiveOpenAiKey(options)) return OPENAI_EMBEDDING_MODEL
  return getEmbeddingModel()
}

function formatBatchInput(
  batch: readonly string[],
  options: EmbedBatchOptions,
): string[] {
  if (effectiveOpenAiKey(options)) return [...batch]
  const task = options.task ?? 'document'
  return batch.map((text) => formatEmbeddingInput(text, task))
}

/**
 * Generates embeddings for a list of texts.
 * Output order matches input order.
 */
export async function embedBatch(
  texts: readonly string[],
  options: EmbedBatchOptions = {},
): Promise<EmbeddingResult[]> {
  if (texts.length === 0) return []

  const client = options.client ?? getDefaultClient(effectiveOpenAiKey(options))
  const batchSize = getBatchSize(options)
  const model = resolveModel(options)
  const results: EmbeddingResult[] = []
  const startedAt = options.startedAt ?? Date.now()

  try {
    for (let start = 0; start < texts.length; start += batchSize) {
      const batch = texts.slice(start, start + batchSize)
      const response = await createWithBackoff(
        client,
        { model, input: formatBatchInput(batch, options) },
        startedAt,
      )

      const embeddings = orderedEmbeddings(response.data, batch.length)
      let batchTokens = 0
      for (let i = 0; i < embeddings.length; i += 1) {
        const raw = embeddings[i]?.embedding
        const text = batch[i] ?? ''
        if (raw === undefined) {
          throw new EmbeddingError('embedding_provider_error', 'Embedding provider omitted a result')
        }

        const normalized = padEmbeddingToSchema(parseEmbeddingVector(raw))
        validateEmbeddingDimensions(normalized)
        const tokenCount = estimateTokens(text)
        batchTokens += tokenCount
        results.push({
          embedding: normalized,
          tokenCount,
        })
      }

      if (options.orgId) {
        await recordUsage({
          orgId: options.orgId,
          studyId: options.studyId ?? null,
          userId: options.userId ?? null,
          kind: options.task === 'query' ? 'embedding_query' : 'embedding_document',
          provider: effectiveOpenAiKey(options) ? 'openai' : resolveEmbeddingProvider(),
          model,
          inputTokens: batchTokens,
          outputTokens: 0,
          keySource: effectiveOpenAiKey(options) ? 'org' : 'platform',
        })
      }
    }

    return results
  } catch (err) {
    throw sanitizeEmbeddingError(err)
  }
}

/**
 * Embedding of one query, used by retrieval.
 */
export async function embedQuery(text: string, options: EmbedBatchOptions = {}): Promise<number[]> {
  const [result] = await embedBatch([text], { ...options, task: options.task ?? 'query' })
  if (!result) {
    throw new EmbeddingError('embedding_provider_error', 'Embedding provider omitted a query result')
  }

  validateEmbeddingDimensions(result.embedding)
  return result.embedding
}
