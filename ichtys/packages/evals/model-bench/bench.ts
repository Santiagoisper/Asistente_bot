import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  SYSTEM_PROMPT,
  answerSchema,
  buildContext,
  buildUserPrompt,
  selectRelevantExcerpt,
  type AnswerResult,
  type Evidence,
} from '@ichtys/rag'
import type { RetrievedChunk } from '@ichtys/rag/retriever'
import { scoreCase } from '../scoring'
import { FormalEvalDatasetSchema, type CaseResult, type FormalEvalCase } from '../types'
import { freezeContext, hashContexts, loadMockChunks } from './context'
import type { CompletionFn } from './openai-compat'

/**
 * Banco de pruebas para comparar modelos (propios o de frontera) sobre la tarea de respuesta con citas.
 * Usa los prompts REALES de producción (SYSTEM_PROMPT, buildContext, buildUserPrompt) y el esquema
 * REAL de salida (answerSchema), con contexto congelado e idéntico para todos los modelos.
 *
 * Mide solo el modelo: con el contexto fijo, las métricas de documento y sección no discriminan
 * entre modelos y por eso no entran al ranking (se informan aparte).
 */

const HERE = fileURLToPath(new URL('.', import.meta.url))

export const JSON_INSTRUCTION =
  'Respond with ONLY one JSON object, no markdown fences, no extra text, with exactly these keys: ' +
  '"answer" (string), "confidence" (one of "high", "medium", "low", "insufficient_evidence"), ' +
  '"citationIndices" (array of 1-based integers of the excerpts you cited, empty if none).'

export type ParseOutcome = {
  strictJson: boolean
  lenientJson: boolean
  schemaOk: boolean
  parsed: { answer: string; confidence: string; citationIndices: number[] } | null
}

/** Estricto = el texto completo es el JSON. Indulgente = se rescata el primer objeto {...} (cercas, charla previa). */
export function parseModelOutput(text: string): ParseOutcome {
  const attempt = (s: string): unknown => {
    try {
      return JSON.parse(s)
    } catch {
      return undefined
    }
  }
  const trimmed = text.trim()
  let value = attempt(trimmed)
  const strictJson = value !== undefined && typeof value === 'object' && value !== null
  if (!strictJson) {
    const start = trimmed.indexOf('{')
    const end = trimmed.lastIndexOf('}')
    value = start >= 0 && end > start ? attempt(trimmed.slice(start, end + 1)) : undefined
  }
  const lenientJson = value !== undefined && typeof value === 'object' && value !== null
  const checked = lenientJson ? answerSchema.safeParse(value) : null
  return {
    strictJson,
    lenientJson,
    schemaOk: checked?.success === true,
    parsed: checked?.success ? checked.data : null,
  }
}

/**
 * Reproduce el paso de producción: índices → evidencias reales.
 * Con `productionSafetyNet` (apagado en el banco) las citas inexistentes degradan a «insuficiente», como en
 * producción. El banco lo deja APAGADO a propósito: evalúa lo que el modelo afirmó, no lo que la red de
 * seguridad corrige después. Un modelo que contesta con seguridad citando fragmentos que no existen falla.
 */
export function toAnswerResult(
  question: string,
  parsed: NonNullable<ParseOutcome['parsed']>,
  contexts: RetrievedChunk[],
  productionSafetyNet = false,
): AnswerResult {
  if (parsed.confidence === 'insufficient_evidence') {
    return { answer: parsed.answer, confidence: 'insufficient_evidence', evidences: [] }
  }
  const seen = new Set<number>()
  const evidences: Evidence[] = []
  for (const idx of parsed.citationIndices) {
    const chunk = contexts[idx - 1]
    if (!chunk || seen.has(idx)) continue
    seen.add(idx)
    evidences.push({
      citationIndex: idx,
      chunkId: chunk.chunkId,
      documentId: chunk.documentId,
      documentVersionId: chunk.documentVersionId,
      pageStart: chunk.pageStart,
      pageEnd: chunk.pageEnd,
      sectionTitle: chunk.sectionTitle,
      excerpt: selectRelevantExcerpt(chunk.content, `${question}\n${parsed.answer}`),
    })
  }
  if (evidences.length === 0 && productionSafetyNet) {
    return { answer: parsed.answer, confidence: 'insufficient_evidence', evidences: [] }
  }
  return { answer: parsed.answer, confidence: parsed.confidence as AnswerResult['confidence'], evidences }
}

export type BenchCase = CaseResult & {
  strictJson: boolean
  lenientJson: boolean
  schemaOk: boolean
  inputTokens: number | null
  outputTokens: number | null
  fullAnswer: string
  rawOutput: string
  error: string | null
}

export type BenchReport = {
  label: string
  contextHash: string
  total: number
  passCount: number
  passRate: number
  strictJsonRate: number
  lenientJsonRate: number
  schemaRate: number
  insufficientEvidenceAccuracy: number
  keywordMatchRate: number
  meanLatencyMs: number
  p95LatencyMs: number
  outputTokensPerSecond: number | null
  errors: number
  cases: BenchCase[]
}

export function loadCases(path = join(HERE, '..', 'dataset', 'mock-metabolic-eval-cases.json')): FormalEvalCase[] {
  return FormalEvalDatasetSchema.parse(JSON.parse(readFileSync(path, 'utf8'))).cases
}

/** Contexto por caso a partir de una recuperación externa (id de caso → ids de fragmento, en orden). Falla si falta un caso o un fragmento. */
export function contextsFromRetrieval(cases: FormalEvalCase[], all: RetrievedChunk[], retrieved: Record<string, string[]>): RetrievedChunk[][] {
  const byId = new Map(all.map((c) => [c.chunkId, c]))
  return cases.map((c) => {
    const ids = retrieved[c.id]
    if (!ids) throw new Error(`la recuperación no trae el caso ${c.id}`)
    return ids.map((id, rank) => {
      const chunk = byId.get(id)
      if (!chunk) throw new Error(`fragmento desconocido en la recuperación: ${id}`)
      return { ...chunk, similarityScore: 1 - rank * 0.01 }
    })
  })
}

export async function runBench(opts: { label: string; complete: CompletionFn; cases?: FormalEvalCase[]; retrieved?: Record<string, string[]> }): Promise<BenchReport> {
  const cases = opts.cases ?? loadCases()
  const all = loadMockChunks()
  const contexts = opts.retrieved ? contextsFromRetrieval(cases, all, opts.retrieved) : cases.map((c) => freezeContext(c.question, c.expectedEvidenceKeywords, all))
  const results: BenchCase[] = []

  for (const [i, c] of cases.entries()) {
    const ctx = contexts[i] ?? []
    const messages = [
      { role: 'system' as const, content: SYSTEM_PROMPT },
      { role: 'user' as const, content: `${buildUserPrompt(c.question, buildContext(ctx))}\n\n${JSON_INSTRUCTION}` },
    ]
    try {
      const out = await opts.complete(messages)
      const p = parseModelOutput(out.text)
      const answer: AnswerResult = p.parsed
        ? toAnswerResult(c.question, p.parsed, ctx)
        : { answer: out.text, confidence: 'low', evidences: [] }
      const scored = scoreCase(c, answer, out.latencyMs)
      // Sin JSON válido no hay citas ni confianza: el puntaje ya falla; acá solo se corrige la causa informada.
      results.push({
        ...scored,
        failureReason: !p.schemaOk && scored.status === 'FAIL' ? 'la salida no cumple el esquema JSON de producción' : scored.failureReason,
        strictJson: p.strictJson,
        lenientJson: p.lenientJson,
        schemaOk: p.schemaOk,
        inputTokens: out.inputTokens,
        outputTokens: out.outputTokens,
        fullAnswer: answer.answer,
        rawOutput: out.text,
        error: null,
      })
    } catch (err) {
      results.push({
        caseId: c.id,
        question: c.question,
        expectedConfidence: c.expectedConfidence,
        actualConfidence: 'error',
        answerSnippet: '',
        evidenceCount: 0,
        matchedExpectedKeywords: false,
        forbiddenKeywordsFound: false,
        matchedExpectedSection: null,
        insufficientEvidenceCorrect: false,
        status: 'ERROR',
        failureType: null,
        failureReason: err instanceof Error ? err.message : String(err),
        durationMs: 0,
        strictJson: false,
        lenientJson: false,
        schemaOk: false,
        inputTokens: null,
        outputTokens: null,
        fullAnswer: '',
        rawOutput: '',
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }
  return summarize(opts.label, hashContexts(contexts), results)
}

const rate = (n: number, d: number): number => (d === 0 ? 0 : n / d)

export function summarize(label: string, contextHash: string, cases: BenchCase[]): BenchReport {
  const ok = cases.filter((c) => c.status !== 'ERROR')
  const grounded = ok.filter((c) => c.expectedConfidence !== 'insufficient_evidence')
  const adversarial = ok.filter((c) => c.expectedConfidence === 'insufficient_evidence')
  const lat = ok.map((c) => c.durationMs).sort((a, b) => a - b)
  const totalOut = ok.reduce((s, c) => s + (c.outputTokens ?? 0), 0)
  const totalMs = ok.reduce((s, c) => s + c.durationMs, 0)
  const hasTokens = ok.every((c) => c.outputTokens !== null) && ok.length > 0
  return {
    label,
    contextHash,
    total: cases.length,
    passCount: cases.filter((c) => c.status === 'PASS').length,
    passRate: rate(cases.filter((c) => c.status === 'PASS').length, cases.length),
    strictJsonRate: rate(cases.filter((c) => c.strictJson).length, cases.length),
    lenientJsonRate: rate(cases.filter((c) => c.lenientJson).length, cases.length),
    schemaRate: rate(cases.filter((c) => c.schemaOk).length, cases.length),
    insufficientEvidenceAccuracy: rate(adversarial.filter((c) => c.insufficientEvidenceCorrect).length, adversarial.length),
    keywordMatchRate: rate(grounded.filter((c) => c.matchedExpectedKeywords).length, grounded.length),
    meanLatencyMs: lat.length === 0 ? 0 : Math.round(lat.reduce((s, v) => s + v, 0) / lat.length),
    p95LatencyMs: lat.length === 0 ? 0 : (lat[Math.min(lat.length - 1, Math.ceil(lat.length * 0.95) - 1)] ?? 0),
    outputTokensPerSecond: hasTokens && totalMs > 0 ? Number(((totalOut / totalMs) * 1000).toFixed(1)) : null,
    errors: cases.filter((c) => c.status === 'ERROR').length,
    cases,
  }
}

export function renderMarkdown(reports: BenchReport[], note: string): string {
  const pct = (v: number): string => `${(v * 100).toFixed(0)}%`
  const head =
    '| Modelo | Aciertos | JSON estricto | Cumple esquema | «Sin evidencia» bien | Palabras clave | Latencia media | p95 | Tokens/s | Errores |\n|---|---|---|---|---|---|---|---|---|---|'
  const rows = reports.map(
    (r) =>
      `| ${r.label} | ${r.passCount}/${r.total} | ${pct(r.strictJsonRate)} | ${pct(r.schemaRate)} | ${pct(r.insufficientEvidenceAccuracy)} | ${pct(r.keywordMatchRate)} | ${r.meanLatencyMs} ms | ${r.p95LatencyMs} ms | ${r.outputTokensPerSecond ?? 'n/d'} | ${r.errors} |`,
  )
  const detail = reports
    .map((r) => {
      const lines = r.cases.map(
        (c) => `- ${c.caseId} ${c.status}${c.failureReason ? ` — ${c.failureReason}` : ''}\n  - Respuesta: ${c.fullAnswer.replace(/\s+/g, ' ').slice(0, 400)}`,
      )
      return `### ${r.label}\n\n${lines.join('\n')}`
    })
    .join('\n\n')
  return `# Banco de modelos — respuesta con citas\n\n${note}\n\nContexto congelado: ${reports[0]?.contextHash ?? 'n/d'} (idéntico para todos los modelos).\n\n${head}\n${rows.join('\n')}\n\n## Respuestas caso por caso (para revisión humana)\n\n${detail}\n`
}
