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
  fetchImpl?: typeof fetch
}

export function makeOpenAiCompat(cfg: OpenAiCompatConfig): CompletionFn {
  const doFetch = cfg.fetchImpl ?? fetch
  const url = `${cfg.baseUrl.replace(/\/+$/, '')}/chat/completions`
  return async (messages) => {
    const started = Date.now()
    const res = await doFetch(url, {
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
