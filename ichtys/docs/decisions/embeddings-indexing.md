# Embeddings and Vector Indexing Decision

## Decision

Phase 5 uses OpenAI `text-embedding-3-small` for chunk embeddings. The model is
the project default because it provides the expected 1536 dimensions for the
existing `chunks.embedding VECTOR(1536)` schema while keeping indexing cost low
for clinical document batches.

No retrieval API is introduced in this phase. The only goal is to persist
tenant-scoped vectors so Phase 6 can implement filtered retrieval.

## Embedder

`packages/ingestion/embedder.ts` wraps the provider behind a small typed
interface. Production uses the OpenAI SDK; tests inject a mock client through
the wrapper. The embedder:

- accepts text batches
- splits requests into bounded batches
- validates every vector has 1536 dimensions
- preserves input/output order
- returns approximate token counts for chunk metadata
- converts provider failures into sanitized codes

Sanitized embedding errors are:

- `embedding_provider_error`
- `embedding_dimension_mismatch`
- `embedding_rate_limited`

The embedder does not log chunk content, prompts, patient details, or provider
payloads.

## Indexing

`packages/ingestion/indexer.ts` receives a context already authorized by the
HTTP layer:

- `userId`
- `orgId`
- `studyId`
- `documentId`
- `documentVersionId`

The indexer still revalidates `document_versions` and `documents` with
`organization_id` + `study_id` before touching chunks. It then loads only chunks
for that exact document version with `embedding IS NULL`, generates embeddings,
and updates each chunk with a `WHERE` clause that repeats:

- `chunks.id`
- `chunks.document_id`
- `chunks.document_version_id`
- `chunks.organization_id`
- `chunks.study_id`

This prevents a stale or malformed context from writing vectors onto chunks
outside the authorized tenant/study boundary.

## Status semantics

`document_versions.status = ready` now means:

1. PDF downloaded from private Blob
2. text extracted by page
3. pages persisted
4. chunks persisted with tenant metadata
5. embeddings generated and persisted

If embeddings fail, status becomes `error` with a sanitized error code. The
document is not considered searchable until embeddings complete.

## Audit

Embedding indexing writes mandatory audit logs:

- `embeddings.started`
- `embeddings.completed`
- `embeddings.failed`

Each audit row carries `organization_id`, `study_id`, `user_id`,
`resource_type = document_version`, and `resource_id = documentVersionId`.

## Vectores propios (Fase 3, parte B)

Existe un cuarto proveedor de vectores, `selfhosted`: cualquier servidor con la interfaz
`/v1/embeddings` de OpenAI que el operador declare por entorno. **No se activa solo.** Se elige
únicamente con `SENSITIVE_DATA_POLICY=self-hosted-only` o con `EMBEDDING_PROVIDER=selfhosted`
explícito; sin eso, todo funciona como antes.

Variables (`SELF_HOSTED_EMBEDDING_*`): `BASE_URL`, `MODEL`, `DIMENSIONS` (obligatorias),
`API_KEY` y `PREFIX=e5` (opcionales), y `RESIDENCY=self-hosted` para declarar que el servidor
está bajo control del operador. La residencia **la declara el operador; nunca se deduce de la
dirección**. Sin declararla, la política la trata como externa y bloquea. Falta cualquier dato
obligatorio, dirección inválida o con credenciales, o dimensiones fuera de 1 a 1536: falla cerrado.

Las dimensiones se rellenan con ceros hasta 1536 (el coseno no cambia), así que no hay
migración de la base. Solo se acepta el largo declarado.

### Procedimiento de re-indexado (obligatorio al cambiar de proveedor)

Los espacios vectoriales de distintos modelos **no son comparables**, aunque midan lo mismo. Al
pasar a `selfhosted` hay que re-indexar **todos** los estudios con `scripts/re-embed-study.ts`
antes de abrir las consultas. La huella `proveedor:modelo:dirección` se compara al indexar
(`chunk-reuse.ts`) y también **al consultar** (`packages/rag/embedding-space-guard.ts`): antes de
generar el vector de la pregunta se leen las huellas guardadas del estudio (auditoría
`embeddings.started`, una por documento con vectores) y se comparan con la de hoy.

Modo (`EMBEDDING_FINGERPRINT_GUARD`): `off` no mira; `warn` registra el desvío y deja consultar
(**por defecto**, nada cambia al desplegar); `enforce` rechaza con `RetrievalError`
`embedding_space_mismatch` (por defecto con `SENSITIVE_DATA_POLICY=self-hosted-only`; un valor
desconocido también es `enforce`). Un documento sin huella (indexado antes de que existiera) es
«desconocido»: no bloquea. En `enforce`, si no se puede leer la auditoría, se rechaza; en `warn`, se
sigue. El resultado se guarda 30 s en memoria. El aviso lleva solo las huellas, nunca ids ni contenido.

Orden de salida segura: desplegar con `warn` → re-indexar todo → comprobar que el aviso ya no sale →
pasar a `enforce`.

## Out of scope

- retrieval
- answer engine
- chat
- generated citations
- reranking or hybrid search
