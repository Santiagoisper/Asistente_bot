import { and, desc, eq, isNotNull } from 'drizzle-orm'
import { auditLogs, chunks, db } from '@ichtys/db'
import { getEmbeddingFingerprint } from '@ichtys/ingestion/embedding-config'
import { getSensitiveDataPolicy } from '@ichtys/llm'

/**
 * embedding-space-guard.ts - evita buscar con vectores de otro espacio vectorial.
 *
 * Vectores de distinto proveedor o modelo NO son comparables, aunque midan lo mismo (1536 por el
 * relleno de ceros): la búsqueda no falla, devuelve fragmentos sin relación y nadie se entera.
 * Al indexar cada documento se guarda su huella `proveedor:modelo:dirección` en la auditoría
 * (`embeddings.started`). Antes de consultar se compara con la huella de hoy.
 *
 * Modo (`EMBEDDING_FINGERPRINT_GUARD`):
 *   - `off`: no mira nada.
 *   - `warn`: registra el desvío y deja consultar. Es el modo por defecto: nada cambia al desplegar.
 *   - `enforce`: rechaza la consulta. Es el modo por defecto con `SENSITIVE_DATA_POLICY=self-hosted-only`.
 * Un valor desconocido es `enforce` (el más estricto).
 *
 * Un documento sin huella registrada (indexado antes de que existiera) es "desconocido": no se
 * puede afirmar que esté mal, así que no bloquea; se cuenta en el aviso.
 */

export type FingerprintGuardMode = 'off' | 'warn' | 'enforce'

export const FINGERPRINT_GUARD_ENV = 'EMBEDDING_FINGERPRINT_GUARD'

type EnvLike = Record<string, string | undefined>

export function resolveFingerprintGuardMode(env: EnvLike = process.env): FingerprintGuardMode {
  const raw = env[FINGERPRINT_GUARD_ENV]?.trim().toLowerCase()
  if (raw === 'off' || raw === 'warn' || raw === 'enforce') return raw
  if (raw) return 'enforce'
  return getSensitiveDataPolicy(env) === 'self-hosted-only' ? 'enforce' : 'warn'
}

export interface EmbeddingSpaceVerdict {
  /** Huellas guardadas distintas de la actual (sin repetir). */
  mismatched: string[]
  /** Documentos con vectores pero sin huella registrada. */
  unknown: number
}

/** `stored`: una huella por documento con vectores; `null` si no hay registro. */
export function evaluateEmbeddingSpace(
  current: string,
  stored: ReadonlyArray<string | null>,
): EmbeddingSpaceVerdict {
  const mismatched = new Set<string>()
  let unknown = 0
  for (const fingerprint of stored) {
    if (fingerprint === null) unknown += 1
    else if (fingerprint !== current) mismatched.add(fingerprint)
  }
  return { mismatched: [...mismatched].sort(), unknown }
}

/** Una huella por documento (la última `embeddings.started`) entre los que tienen vectores. */
export async function loadStoredFingerprints(
  orgId: string,
  studyId: string,
): Promise<Array<string | null>> {
  const embedded = await db
    .selectDistinct({ documentVersionId: chunks.documentVersionId })
    .from(chunks)
    .where(
      and(
        eq(chunks.organizationId, orgId),
        eq(chunks.studyId, studyId),
        isNotNull(chunks.embedding),
      ),
    )
  if (embedded.length === 0) return []

  const audits = await db
    .select({ resourceId: auditLogs.resourceId, metadata: auditLogs.metadata })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.organizationId, orgId),
        eq(auditLogs.studyId, studyId),
        eq(auditLogs.action, 'embeddings.started'),
      ),
    )
    .orderBy(desc(auditLogs.createdAt))

  const latest = new Map<string, string | null>()
  for (const row of audits) {
    if (row.resourceId === null || latest.has(row.resourceId)) continue
    const metadata = row.metadata
    const fingerprint =
      typeof metadata === 'object' && metadata !== null
        ? (metadata as Record<string, unknown>).embeddingFingerprint
        : undefined
    latest.set(row.resourceId, typeof fingerprint === 'string' ? fingerprint : null)
  }
  return embedded.map((row) => latest.get(row.documentVersionId) ?? null)
}

const CACHE_TTL_MS = 30_000
const storedCache = new Map<string, { at: number; value: Array<string | null> }>()

export function clearFingerprintCache(): void {
  storedCache.clear()
}

/** Igual que `loadStoredFingerprints`, pero con 30 s de memoria: la consulta del chat es frecuente. */
async function loadStoredFingerprintsCached(
  orgId: string,
  studyId: string,
): Promise<Array<string | null>> {
  const key = `${orgId}:${studyId}`
  const hit = storedCache.get(key)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value
  const value = await loadStoredFingerprints(orgId, studyId)
  storedCache.set(key, { at: Date.now(), value })
  return value
}

export class EmbeddingSpaceMismatchError extends Error {
  constructor(readonly verdict: EmbeddingSpaceVerdict) {
    super('Study vectors were indexed with a different embedding model; re-index before searching')
    this.name = 'EmbeddingSpaceMismatchError'
  }
}

export interface EmbeddingSpaceGuardDeps {
  env?: EnvLike
  currentFingerprint?: () => string
  loadStored?: typeof loadStoredFingerprints
  warn?: (message: string, detail: Record<string, unknown>) => void
}

/**
 * Se llama antes de generar el vector de la consulta. En `warn` y `enforce` mira el estudio;
 * si no hay desvío no hace nada. Solo `enforce` lanza.
 */
export async function assertEmbeddingSpaceMatches(
  orgId: string,
  studyId: string,
  deps: EmbeddingSpaceGuardDeps = {},
): Promise<void> {
  const mode = resolveFingerprintGuardMode(deps.env ?? process.env)
  if (mode === 'off') return

  const current = (deps.currentFingerprint ?? getEmbeddingFingerprint)()
  const warn = deps.warn ?? ((m, d) => console.warn(m, d))
  let stored: Array<string | null>
  try {
    stored = await (deps.loadStored ?? loadStoredFingerprintsCached)(orgId, studyId)
  } catch (err) {
    // En `warn` un fallo de lectura no puede romper la búsqueda; en `enforce` no se puede verificar: se rechaza.
    if (mode === 'enforce') throw err
    warn('[retriever] embedding space check skipped', { code: 'embedding_space_check_failed', mode })
    return
  }
  const verdict = evaluateEmbeddingSpace(current, stored)
  if (verdict.mismatched.length === 0) return

  // Nunca se registran ids ni contenido: solo las huellas (proveedor:modelo:dirección).
  warn('[retriever] embedding space mismatch', {
    code: 'embedding_space_mismatch',
    mode,
    current,
    indexedWith: verdict.mismatched,
    unknownDocuments: verdict.unknown,
  })
  if (mode === 'enforce') throw new EmbeddingSpaceMismatchError(verdict)
}
