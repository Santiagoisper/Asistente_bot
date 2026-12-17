import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Prueba de arquitectura: la lista CERRADA de archivos que pueden hablar con un proveedor de IA.
 * Si aparece un archivo nuevo con un SDK de IA o un host de IA, esta prueba falla y obliga a
 * decidir, junto con la política de datos sensibles (packages/llm/data-policy.ts), si ese
 * archivo pasa por el guardia. Ampliar la lista es una decisión de seguridad, no un trámite.
 */
const ROOT = join(__dirname, '..', '..', '..')
const SKIP_DIRS = new Set(['node_modules', '.next', '.turbo', 'dist', '.git', 'coverage', '__tests__', 'tests'])
const SOURCE = /\.(ts|tsx|mjs|js)$/
const AI_SURFACE =
  /@ai-sdk\/(anthropic|openai|google|groq)|from 'openai'|from "openai"|@anthropic-ai\/sdk|@elevenlabs\/elevenlabs-js|api\.anthropic\.com|api\.openai\.com|generativelanguage\.googleapis|api\.groq\.com|openrouter\.ai|deepgram|assemblyai|api\.elevenlabs|chat\/completions/

/** Carpetas donde el SDK de voz puede vivir hasta que haya política de egreso propia (R7). */
const ALLOWED_VOICE_PREFIX = 'apps/web/lib/voice/'

/** Archivo → por qué puede tocar un proveedor y cómo queda cubierto. */
const ALLOWED: Record<string, string> = {
  'packages/llm/provider.ts': 'punto de salida del modelo de lenguaje: createLanguageModel aplica la política',
  'packages/llm/provider-health.ts': 'ping «ping» sin contenido; no lleva datos de ningún sujeto ni protocolo',
  'packages/ingestion/embedder.ts': 'vectores: getDefaultClient aplica la política antes de crear el cliente',
  'packages/ingestion/embedding-config.ts': 'solo direcciones por defecto de los proveedores de vectores',
  'packages/ingestion/study-spec.ts': 'comentario sobre @ai-sdk/anthropic; no abre conexiones',
  'scripts/re-embed-study.ts': 'script manual: aplica la política antes de enviar',
  'scripts/lib/seed-mock-chunks-lib.ts': 'script de demostración con documentos de ejemplo, sin datos reales',
  'scripts/e2e-general.mjs': 'sonda manual de conectividad con un texto fijo, sin datos de sujetos ni protocolos',
  'scripts/test-gemini.mjs': 'sonda manual de conectividad con un texto fijo',
  'scripts/test-groq.mjs': 'sonda manual de conectividad con un texto fijo',
  'scripts/test-llm-auto.mjs': 'sonda manual de conectividad con un texto fijo',
  'scripts/populate-chunks.mjs': 'carga de documentos de ejemplo (mock), sin datos reales',
  'packages/evals/model-bench/openai-compat.ts':
    'banco de modelos (Fase 2): dirección configurable sin valor por defecto; solo documentos sintéticos, con la marca verificada en context.ts',
  'packages/evals/model-bench/run.ts': 'ejecutor manual del banco de modelos: solo sintéticos; una corrida fuera de esta máquina es un gasto aprobado por Santiago',
  'scripts/soa-fixtures/baseline.ts': 'harness de pruebas que intercepta la llamada; no envía datos reales',
  'apps/web/lib/voice/elevenlabs-client.ts':
    'único punto previsto del SDK ElevenLabs (servidor); sin datos clínicos hasta política de egreso y Calidad',
}

function isAllowed(rel: string): boolean {
  if (rel in ALLOWED) return true
  if (rel.startsWith(ALLOWED_VOICE_PREFIX)) return true
  return false
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) walk(full, out)
    else if (SOURCE.test(name) && !name.endsWith('.d.ts') && !/\.test\./.test(name)) out.push(full)
  }
  return out
}

describe('salidas hacia proveedores de IA', () => {
  it('solo los archivos de la lista cerrada tocan un SDK o un host de IA', () => {
    const found = new Set<string>()
    for (const sub of ['apps', 'packages', 'scripts']) {
      for (const file of walk(join(ROOT, sub))) {
        if (AI_SURFACE.test(readFileSync(file, 'utf8'))) found.add(relative(ROOT, file))
      }
    }
    const unexpected = [...found].filter((f) => !isAllowed(f))
    expect(unexpected, 'archivo nuevo que habla con un proveedor de IA: decidí si pasa por la política de datos sensibles').toEqual([])
  })

  it('el banco de modelos solo envía documentos con la marca de dato sintético', () => {
    const ctx = readFileSync(join(ROOT, 'packages/evals/model-bench/context.ts'), 'utf8')
    const bench = readFileSync(join(ROOT, 'packages/evals/model-bench/bench.ts'), 'utf8')
    expect(ctx).toMatch(/!text\.includes\(SYNTHETIC_MARKER\)/)
    expect(bench).toMatch(/loadMockChunks\(\)/)
  })

  it('los dos puntos de salida de datos reales llaman al guardia', () => {
    expect(readFileSync(join(ROOT, 'packages/llm/provider.ts'), 'utf8')).toMatch(/assertLlmEgressAllowed\(purpose, provider\)/)
    expect(readFileSync(join(ROOT, 'packages/ingestion/embedder.ts'), 'utf8')).toMatch(/assertEmbeddingEgressAllowed\(/)
    expect(readFileSync(join(ROOT, 'scripts/re-embed-study.ts'), 'utf8')).toMatch(/assertEmbeddingEgressAllowed\(/)
  })
})
