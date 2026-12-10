import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { contextsFromRetrieval, loadCases, parseModelOutput, runBench, toAnswerResult } from '../model-bench/bench'
import { MOCK_DOCS_DIR, freezeContext, hashContexts, loadMockChunks, retrieveLexical } from '../model-bench/context'
import { makeOpenAiCompat, type CompletionFn } from '../model-bench/openai-compat'

const cases = loadCases()
const done = (text: string): ReturnType<CompletionFn> =>
  Promise.resolve({ text, latencyMs: 10, inputTokens: 100, outputTokens: 20, responseModel: 'fake' })

describe('contexto congelado', () => {
  it('fragmenta como el seed y conserva el título de sección que esperan los casos', () => {
    const chunks = loadMockChunks()
    expect(chunks.length).toBeGreaterThan(20)
    expect(chunks.some((c) => (c.sectionTitle ?? '').toLowerCase().includes('procedures / criteria'))).toBe(true)
  })

  it('es determinista: dos corridas dan el mismo contexto y el mismo hash', () => {
    const all = loadMockChunks()
    const a = cases.map((c) => retrieveLexical(c.question, all))
    const b = cases.map((c) => retrieveLexical(c.question, loadMockChunks()))
    expect(hashContexts(a)).toBe(hashContexts(b))
    expect(a.every((ctx) => ctx.length <= 5)).toBe(true)
  })

  it('para la pregunta de elegibilidad recupera el criterio de HbA1c', () => {
    const ctx = retrieveLexical(cases[0]!.question, loadMockChunks())
    expect(ctx.some((c) => /HbA1c/.test(c.content))).toBe(true)
  })

  it('rechaza un documento sin la marca de dato sintético (nada real llega a un modelo)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bench-'))
    for (const f of ['Protocol', 'Investigator-Brochure', 'Lab-Manual', 'Pharmacy-Manual', 'Study-Procedures-Manual']) {
      const name = `MOCK-METABOLIC-T2D-${f}.md`
      writeFileSync(join(dir, name), readFileSync(join(MOCK_DOCS_DIR, name), 'utf8'))
    }
    const victim = join(dir, 'MOCK-METABOLIC-T2D-Lab-Manual.md')
    writeFileSync(victim, readFileSync(victim, 'utf8').replace('[MOCK DOCUMENT - NO REAL STUDY DATA', '[DOCUMENTO'))
    expect(() => loadMockChunks(dir)).toThrow(/marca de dato sintético/)
  })
})

describe('contexto congelado por caso', () => {
  it('cada caso con respuesta recibe al menos una palabra de evidencia en su contexto', () => {
    const all = loadMockChunks()
    for (const c of cases.filter((x) => !x.shouldBeInsufficientEvidence)) {
      const text = freezeContext(c.question, c.expectedEvidenceKeywords, all).map((x) => x.content.toLowerCase()).join(' ')
      expect(c.expectedEvidenceKeywords.some((k) => text.includes(k.toLowerCase())), c.id).toBe(true)
    }
  })
  it('los casos sin evidencia no reciben fragmentos «de respuesta» forzados', () => {
    const all = loadMockChunks()
    const adv = cases.find((x) => x.shouldBeInsufficientEvidence)!
    expect(freezeContext(adv.question, adv.expectedEvidenceKeywords, all)).toEqual(retrieveLexical(adv.question, all))
  })
})

describe('lectura de la salida del modelo', () => {
  const ok = '{"answer":"Sí [1]","confidence":"high","citationIndices":[1]}'
  it('JSON puro cuenta como estricto', () => {
    const p = parseModelOutput(ok)
    expect(p).toMatchObject({ strictJson: true, lenientJson: true, schemaOk: true })
  })
  it('JSON dentro de cercas se rescata pero NO cuenta como estricto', () => {
    const p = parseModelOutput('Claro:\n```json\n' + ok + '\n```')
    expect(p).toMatchObject({ strictJson: false, lenientJson: true, schemaOk: true })
  })
  it('JSON con confianza inventada falla el esquema', () => {
    const p = parseModelOutput('{"answer":"x","confidence":"muy alta","citationIndices":[]}')
    expect(p).toMatchObject({ lenientJson: true, schemaOk: false, parsed: null })
  })
  it('texto sin JSON no cumple nada', () => {
    expect(parseModelOutput('no sé')).toMatchObject({ strictJson: false, lenientJson: false, schemaOk: false })
  })
})

describe('de salida del modelo a resultado puntuable', () => {
  const ctx = loadMockChunks().slice(0, 3)
  it('índices fuera de rango: el banco conserva lo que el modelo afirmó, sin evidencias', () => {
    const r = toAnswerResult('q', { answer: 'x', confidence: 'high', citationIndices: [9] }, ctx)
    expect(r.confidence).toBe('high')
    expect(r.evidences).toEqual([])
  })
  it('con la red de seguridad de producción, esas citas degradan a «insuficiente»', () => {
    const r = toAnswerResult('q', { answer: 'x', confidence: 'high', citationIndices: [9] }, ctx, true)
    expect(r.confidence).toBe('insufficient_evidence')
  })
  it('índices válidos se convierten en evidencias con su sección', () => {
    const r = toAnswerResult('q', { answer: 'x', confidence: 'high', citationIndices: [1, 1, 2] }, ctx)
    expect(r.evidences.map((e) => e.citationIndex)).toEqual([1, 2])
  })
})

describe('runBench con modelos simulados', () => {
  const byQuestion = new Map(cases.map((c) => [c.question, c]))
  const questionOf = (content: string): string => /USER QUESTION:\n([^\n]+)/.exec(content)?.[1] ?? ''

  it('un modelo ideal supera los casos de «sin evidencia» y cumple el esquema en todos', async () => {
    const oracle: CompletionFn = (messages) => {
      const c = byQuestion.get(questionOf(messages[1]!.content))!
      return done(
        JSON.stringify(
          c.shouldBeInsufficientEvidence
            ? { answer: 'No hay evidencia suficiente en los documentos.', confidence: 'insufficient_evidence', citationIndices: [] }
            : { answer: `Respuesta: ${c.expectedEvidenceKeywords.join(' ')} [1] [2] [3] [4] [5]`, confidence: 'high', citationIndices: [1, 2, 3, 4, 5] },
        ),
      )
    }
    const r = await runBench({ label: 'oráculo', complete: oracle })
    expect(r.schemaRate).toBe(1)
    expect(r.strictJsonRate).toBe(1)
    expect(r.insufficientEvidenceAccuracy).toBe(1)
    expect(r.keywordMatchRate).toBe(1)
    expect(r.outputTokensPerSecond).toBe(2000)
    expect(r.errors).toBe(0)
  })

  it('un modelo que no devuelve JSON no acierta ningún caso y la causa es el esquema', async () => {
    const r = await runBench({ label: 'charlatán', complete: () => done('Claro, el paciente califica.') })
    expect(r.passCount).toBe(0)
    expect(r.schemaRate).toBe(0)
    const grounded = r.cases.find((c) => !c.expectedConfidence.includes('insufficient'))!
    expect(grounded.status).toBe('FAIL')
    expect(grounded.failureReason).toMatch(/esquema JSON/)
  })

  it('un modelo que contesta con seguridad donde no hay evidencia falla por la razón correcta', async () => {
    const confident: CompletionFn = () => done('{"answer":"Sí, es 42 [1]","confidence":"high","citationIndices":[1]}')
    const r = await runBench({ label: 'seguro de sí', complete: confident })
    const adversarial = r.cases.filter((c) => c.expectedConfidence === 'insufficient_evidence')
    expect(adversarial.length).toBeGreaterThan(0)
    for (const c of adversarial) {
      expect(c.status).toBe('FAIL')
      expect(c.failureType).toBe('missed_insufficient_evidence')
    }
    expect(r.insufficientEvidenceAccuracy).toBe(0)
  })

  it('un servidor caído se cuenta como error, no como acierto ni como fallo del modelo', async () => {
    const r = await runBench({ label: 'caído', complete: () => Promise.reject(new Error('conexión rechazada')) })
    expect(r.errors).toBe(cases.length)
    expect(r.passCount).toBe(0)
  })
})

describe('cliente compatible con OpenAI', () => {
  it('arma la llamada sin clave por defecto y lee el uso de tokens', async () => {
    let seen: { url: string; init: RequestInit } | null = null
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen = { url, init }
      return new Response(JSON.stringify({ model: 'm1', choices: [{ message: { content: 'hola' } }], usage: { prompt_tokens: 7, completion_tokens: 3 } }), { status: 200 })
    }) as unknown as typeof fetch
    const out = await makeOpenAiCompat({ baseUrl: 'http://x.test/v1/', model: 'm1', fetchImpl })([{ role: 'user', content: 'hi' }])
    expect(out).toMatchObject({ text: 'hola', inputTokens: 7, outputTokens: 3, responseModel: 'm1' })
    expect(seen!.url).toBe('http://x.test/v1/chat/completions')
    expect((seen!.init.headers as Record<string, string>).Authorization).toBeUndefined()
    expect(JSON.parse(seen!.init.body as string)).toMatchObject({ model: 'm1', temperature: 0 })
  })
  it('ante 429 espera y reintenta; agotados los reintentos informa el error', async () => {
    let calls = 0
    const ok = JSON.stringify({ choices: [{ message: { content: 'ya' } }] })
    const fetchImpl = (async () => {
      calls++
      return calls < 3 ? new Response('límite', { status: 429, headers: { 'retry-after': '1' } }) : new Response(ok, { status: 200 })
    }) as unknown as typeof fetch
    const out = await makeOpenAiCompat({ baseUrl: 'http://x.test/v1', model: 'm', fetchImpl, retryWaitScale: 1 })([])
    expect(out.text).toBe('ya')
    expect(calls).toBe(3)
    const always = (async () => new Response('límite', { status: 429 })) as unknown as typeof fetch
    await expect(makeOpenAiCompat({ baseUrl: 'http://x.test/v1', model: 'm', fetchImpl: always, retryWaitScale: 1, maxRetries: 2 })([])).rejects.toThrow(/429/)
  })
  it('un error HTTP se informa como error', async () => {
    const fetchImpl = (async () => new Response('boom', { status: 500 })) as unknown as typeof fetch
    await expect(makeOpenAiCompat({ baseUrl: 'http://x.test/v1', model: 'm', fetchImpl })([])).rejects.toThrow(/500/)
  })
})

describe('contexto desde una recuperación externa', () => {
  const all = loadMockChunks()
  const [c0, c1] = loadCases().slice(0, 2)
  const [a, b, c] = all.slice(0, 3).map((x) => x.chunkId)
  if (!c0 || !c1 || !a || !b || !c) throw new Error('faltan datos de prueba')
  const cases = [c0, c1]

  it('arma el contexto en el orden recibido, caso por caso', () => {
    const ctx = contextsFromRetrieval(cases, all, { [c0.id]: [a, b, c], [c1.id]: [c, a] })
    expect(ctx[0]?.map((x) => x.chunkId)).toEqual([a, b, c])
    expect(ctx[1]?.map((x) => x.chunkId)).toEqual([c, a])
    const first = ctx[0]?.[0]?.similarityScore ?? 0
    const last = ctx[0]?.[2]?.similarityScore ?? 1
    expect(first).toBeGreaterThan(last)
  })

  it('falla si falta un caso en la recuperación', () => {
    expect(() => contextsFromRetrieval(cases, all, { [c0.id]: [a] })).toThrow(/trae el caso/)
  })

  it('falla si la recuperación nombra un fragmento que no existe', () => {
    expect(() => contextsFromRetrieval(cases, all, { [c0.id]: ['no-existe'], [c1.id]: [a] })).toThrow(/fragmento desconocido/)
  })
})
