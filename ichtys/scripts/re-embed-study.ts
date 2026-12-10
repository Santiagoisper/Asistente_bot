/**
 * re-embed-study.ts — re-genera embeddings para todos los chunks de un estudio.
 *
 * NO borra ni re-inserta chunks — solo actualiza el campo embedding con vectores frescos del
 * proveedor activo (el mismo que usa la ingesta: EMBEDDING_PROVIDER / SENSITIVE_DATA_POLICY /
 * SELF_HOSTED_EMBEDDING_*), con su política de datos, sus prefijos y su relleno de ceros.
 * Seguro de correr con citations existentes.
 *
 * Cuándo hace falta: al cambiar de proveedor o de modelo de vectores (p. ej. al pasar a vectores
 * propios). Vectores de espacios distintos NO son comparables aunque midan lo mismo (1536): hay
 * que re-indexar TODOS los estudios antes de buscar con el proveedor nuevo.
 *
 * Uso (con el entorno del proveedor nuevo ya cargado):
 *   DATABASE_URL=<unpooled> npx tsx scripts/re-embed-study.ts [STUDY_ID]
 *
 * Si no se pasa STUDY_ID usa el MOCK por defecto.
 */
import { db, eq } from '../packages/db/index'
import { chunks } from '../packages/db/schema/index'
import { embedBatch } from '../packages/ingestion/embedder'
import { resolveEmbeddingProvider } from '../packages/ingestion/embedding-config'
import { assertEmbeddingEgressAllowed } from '../packages/llm/data-policy'

const DEFAULT_STUDY_ID = '508fa9c9-dbb9-49aa-abd5-7f7fe968bbc6'
const BATCH_SIZE = 20

async function main() {
  // Manda fragmentos de un estudio real al proveedor activo: respeta la política de datos sensibles
  // (embedBatch vuelve a comprobarla antes de crear el cliente).
  assertEmbeddingEgressAllowed(resolveEmbeddingProvider())

  const studyId = process.argv[2] ?? DEFAULT_STUDY_ID
  console.log(`Re-embedding chunks for study: ${studyId}`)

  const rows = await db
    .select({ id: chunks.id, content: chunks.content, sectionTitle: chunks.sectionTitle })
    .from(chunks)
    .where(eq(chunks.studyId, studyId))

  console.log(`Found ${rows.length} chunks`)
  if (rows.length === 0) {
    console.log('No chunks found — nothing to do.')
    process.exit(0)
  }

  let updated = 0
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const batch = rows.slice(i, i + BATCH_SIZE)
    const vectors = await embedBatch(batch.map((row) => row.content), { task: 'document' })
    for (const [index, row] of batch.entries()) {
      const preview = row.content.slice(0, 60).replace(/\n/g, ' ')
      process.stdout.write(`  [${updated + 1}/${rows.length}] "${preview}..." `)
      await db
        .update(chunks)
        .set({ embedding: vectors[index]!.embedding as unknown as string })
        .where(eq(chunks.id, row.id))
      process.stdout.write('✓\n')
      updated++
    }
  }

  console.log(`\n✅ Re-embedded ${updated} chunks for study ${studyId}`)
  process.exit(0)
}

main().catch((e) => {
  console.error('ERROR:', e instanceof Error ? e.message : String(e))
  process.exit(1)
})
