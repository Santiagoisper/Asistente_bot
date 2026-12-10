/**
 * Cliente mínimo para cualquier servidor con la forma de la API de chat de OpenAI
 * (Ollama, llama.cpp, vLLM, SGLang, y también servicios alquilados). La dirección NO tiene
 * valor por defecto: quien lo corre la declara. Es la misma forma que tendrá el adaptador
 * de modelo propio de la Fase 3, por eso no es trabajo descartable.
 *
 * Regla de datos: este módulo solo se usa con documentos sintéticos (ver SYNTHETIC_MARKER en
 * context.ts). Con datos reales la salida debe pasar por la política de @ichtys/llm.
 */

export type ChatMessage = { role: 'system' | 'user'; content: string }

export type CompletionResult = {
  text: string
  latencyMs: number
  inputTokens: number | null
  outputTokens: number | null
  responseModel: string | null
}

export type CompletionFn = (messages: ChatMessage[]) => Promise<CompletionResult>

export interface OpenAiCompatConfig {
  baseUrl: string
  model: string
  apiKey?: string
  temperature?: number
  maxTokens?: number
  timeoutMs?: number
  /** Reintentos ante 429 (por defecto 6). */
  maxRetries?: number
  /** Milisegundos por «segundo» de espera; solo para pruebas. */
  retryWaitScale?: number
  fetchImpl?: typeof fetch
}

export function makeOpenAiCompat(cfg: OpenAiCompatConfig): CompletionFn {
  const doFetch = cfg.fetchImpl ?? fetch
  const url = `${cfg.baseUrl.replace(/\/+$/, '')}/chat/completions`
  return async (messages) => {
    let started = Date.now()
    let res: Response
    for (let attempt = 0; ; attempt++) {
      started = Date.now()
      res = await doFetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        temperature: cfg.temperature ?? 0,
        max_tokens: cfg.maxTokens ?? 1024,
      }),
      signal: AbortSignal.timeout(cfg.timeoutMs ?? 120_000),
      })
      // Límite de uso por minuto (429): se espera lo que pida el servidor y se reintenta; la latencia es la del intento exitoso.
      if (res.status !== 429 || attempt >= (cfg.maxRetries ?? 6)) break
      const wait = Number(res.headers.get('retry-after'))
      await new Promise((r) => setTimeout(r, (Number.isFinite(wait) && wait > 0 ? wait : 15) * (cfg.retryWaitScale ?? 1000)))
    }
    const latencyMs = Date.now() - started
    if (!res.ok) throw new Error(`el servidor respondió ${res.status}: ${(await res.text()).slice(0, 200)}`)
    const data = (await res.json()) as {
      model?: string
      choices?: Array<{ message?: { content?: string | null } }>
      usage?: { prompt_tokens?: number; completion_tokens?: number }
    }
    return {
      text: data.choices?.[0]?.message?.content ?? '',
      latencyMs,
      inputTokens: data.usage?.prompt_tokens ?? null,
      outputTokens: data.usage?.completion_tokens ?? null,
      responseModel: data.model ?? null,
    }
  }
}
