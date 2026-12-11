/**
 * re-embed-study.ts — re-genera embeddings con el proveedor activo y deja la huella en la auditoría.
 *
 * NO borra ni re-inserta chunks — solo actualiza el campo embedding con vectores frescos del
 * proveedor activo (el mismo que usa la ingesta: EMBEDDING_PROVIDER / SENSITIVE_DATA_POLICY /
 * SELF_HOSTED_EMBEDDING_*), con su política de datos, sus prefijos y su relleno de ceros.
 * Seguro de correr con citations existentes.
 *
 * Al terminar cada versión de documento registra `embeddings.started` con la huella actual (y
 * `embeddings.completed`): es lo que lee la guarda de espacio vectorial
 * (packages/rag/embedding-space-guard.ts). Sin esa auditoría la versión seguiría «sin huella» y no
 * se podría pasar la guarda a `enforce`. Si el script se corta a mitad de una versión, no deja la
 * huella nueva: esa versión sigue figurando con la anterior y se vuelve a correr.
 *
 * No imprime texto de los fragmentos (son de estudios reales): solo identificadores y números.
 *
 * Cuándo hace falta: al cambiar de proveedor o de modelo de vectores (p. ej. al pasar a vectores
 * propios). Vectores de espacios distintos NO son comparables aunque midan lo mismo (1536): hay
 * que re-indexar TODOS los estudios antes de buscar con el proveedor nuevo.
 *
 * Uso (con el entorno del proveedor nuevo ya cargado):
 *   DATABASE_URL=<unpooled> npx tsx scripts/re-embed-study.ts <STUDY_ID | --all> [--dry-run]
 *
 * `--dry-run` solo cuenta (documentos, estudios, fragmentos, caracteres): no llama al proveedor ni
 * escribe en la base. Corré siempre primero el modo de prueba. No hay estudio por defecto.
 */
import { db, eq, isNotNull } from '../packages/db/index'
import { auditLogs, chunks } from '../packages/db/schema/index'
import { embedBatch } from '../packages/ingestion/embedder'
import {
  getEmbeddingFingerprint,
  resolveEmbeddingProvider,
} from '../packages/ingestion/embedding-config'
import {
  groupByDocumentVersion,
  parseReEmbedArgs,
  summarizeReEmbed,
  type ReEmbedChunkRow,
} from '../packages/ingestion/re-embed-plan'
import { assertEmbeddingEgressAllowed } from '../packages/llm/data-policy'

const BATCH_SIZE = 20
const SYSTEM_USER = 'system:re-embed-script'

async function main() {
  const args = parseReEmbedArgs(process.argv.slice(2))
  const fingerprint = getEmbeddingFingerprint()

  // Manda fragmentos de estudios reales al proveedor activo: respeta la política de datos sensibles
  // (embedBatch vuelve a comprobarla antes de crear el cliente). En prueba no se manda nada.
  if (!args.dryRun) assertEmbeddingEgressAllowed(resolveEmbeddingProvider())

  const base = db
    .select({
      id: chunks.id,
      content: chunks.content,
      organizationId: chunks.organizationId,
      studyId: chunks.studyId,
      documentId: chunks.documentId,
      documentVersionId: chunks.documentVersionId,
    })
    .from(chunks)
  const rows: ReEmbedChunkRow[] = args.all
    ? await base.where(isNotNull(chunks.documentVersionId))
    : await base.where(eq(chunks.studyId, args.studyId!))
  const units = groupByDocumentVersion(rows)
  const summary = summarizeReEmbed(units)

  console.log(`Huella de destino: ${fingerprint}`)
  console.log(
    `Alcance: ${summary.documents} documentos, ${summary.studies} estudios, ` +
      `${summary.chunks} fragmentos, ${summary.characters} caracteres`,
  )
  if (args.dryRun) {
    console.log('Modo de prueba: no se llamó al proveedor ni se escribió nada.')
    process.exit(0)
  }
  if (units.length === 0) {
    console.log('No hay fragmentos — nada que hacer.')
    process.exit(0)
  }

  let done = 0
  for (const unit of units) {
    for (let i = 0; i < unit.chunkIds.length; i += BATCH_SIZE) {
      const ids = unit.chunkIds.slice(i, i + BATCH_SIZE)
      const vectors = await embedBatch(unit.contents.slice(i, i + BATCH_SIZE), { task: 'document' })
      for (const [index, id] of ids.entries()) {
        await db
          .update(chunks)
          .set({ embedding: vectors[index]!.embedding as unknown as string })
          .where(eq(chunks.id, id))
      }
    }
    // Recién ahora, con todos los vectores de la versión nuevos, se registra la huella nueva.
    await db.insert(auditLogs).values({
      organizationId: unit.organizationId,
      studyId: unit.studyId,
      userId: SYSTEM_USER,
      action: 'embeddings.started',
      resourceType: 'document_version',
      resourceId: unit.documentVersionId,
      metadata: {
        documentId: unit.documentId,
        chunkCount: unit.chunkIds.length,
        embeddingFingerprint: fingerprint,
        source: 're-embed-study',
      },
    })
    await db.insert(auditLogs).values({
      organizationId: unit.organizationId,
      studyId: unit.studyId,
      userId: SYSTEM_USER,
      action: 'embeddings.completed',
      resourceType: 'document_version',
      resourceId: unit.documentVersionId,
      metadata: { documentId: unit.documentId, embeddedChunkCount: unit.chunkIds.length },
    })
    done++
    console.log(`  [${done}/${units.length}] versión ${unit.documentVersionId}: ${unit.chunkIds.length} fragmentos ✓`)
  }

  console.log(`\n✅ Re-indexados ${summary.chunks} fragmentos de ${done} documentos con ${fingerprint}`)
  process.exit(0)
}

main().catch((e) => {
  console.error('ERROR:', e instanceof Error ? e.message : String(e))
  process.exit(1)
})
