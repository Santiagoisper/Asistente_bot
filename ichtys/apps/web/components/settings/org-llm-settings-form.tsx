'use client'

import { useEffect, useState } from 'react'
import {
  PROVIDER_OPTIONS,
  isProviderSelectable,
  providerUnavailableHint,
  type LlmProvider,
  type LlmKeyProvider,
} from './provider-options'
import { rateLimitedText } from '../../lib/security/rate-limit-message'

type LlmKeyStatus = {
  provider: LlmKeyProvider
  configured: boolean
  source: 'org' | 'platform' | 'none'
  hint: string | null
}

type ProviderHealth = {
  provider: string
  status: 'ok' | 'quota_exceeded' | 'invalid_key' | 'error' | 'not_configured'
  message: string | null
  modelId: string | null
}

type OpenAiUsage = {
  available: boolean
  monthToDateUsd: number | null
  periodLabel: string
  message: string | null
}

type SettingsPayload = {
  llmProvider: LlmProvider
  similarityThreshold: number
  topK: number
  providers: Record<string, boolean>
  envDefaultProvider: LlmProvider
  autoChain: string[]
  billingUrls: Record<string, string>
  llmKeys: LlmKeyStatus[]
  openAiUsage: OpenAiUsage | null
}

// GLM salió del producto (E2E 2026-10-22): sin campo de clave OpenRouter.
const KEY_FIELDS: { id: LlmKeyProvider; label: string; env: string }[] = [
  { id: 'anthropic', label: 'Claude (Anthropic)', env: 'ANTHROPIC_API_KEY' },
  { id: 'openai', label: 'OpenAI', env: 'OPENAI_API_KEY' },
  { id: 'google', label: 'Gemini (Google)', env: 'GOOGLE_GENERATIVE_AI_API_KEY' },
  { id: 'groq', label: 'Groq', env: 'GROQ_API_KEY' },
]

const HEALTH_LABELS: Record<ProviderHealth['status'], string> = {
  ok: '✓ Operativo',
  quota_exceeded: '⚠ Sin cuota',
  invalid_key: '✗ Key inválida',
  error: '✗ Error',
  not_configured: '— Sin configurar',
}

const RAG_DEFAULTS = { similarityThreshold: 0.15, topK: 12 }

export function OrgLlmSettingsForm({ canEdit = true }: { canEdit?: boolean }) {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [settings, setSettings] = useState<SettingsPayload | null>(null)
  const [selected, setSelected] = useState<LlmProvider>('auto')
  const [similarityThreshold, setSimilarityThreshold] = useState<number>(RAG_DEFAULTS.similarityThreshold)
  const [topK, setTopK] = useState<number>(RAG_DEFAULTS.topK)
  const [keyInputs, setKeyInputs] = useState<Partial<Record<LlmKeyProvider, string>>>({})
  const [clearKeys, setClearKeys] = useState<Partial<Record<LlmKeyProvider, boolean>>>({})
  const [health, setHealth] = useState<ProviderHealth[] | null>(null)
  const [openAiUsage, setOpenAiUsage] = useState<OpenAiUsage | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function loadSettings() {
    const res = await fetch('/api/org/settings')
    if (!res.ok) throw new Error('load failed')
    const data = (await res.json()) as SettingsPayload
    setSettings(data)
    setSelected(data.llmProvider)
    setSimilarityThreshold(data.similarityThreshold ?? RAG_DEFAULTS.similarityThreshold)
    setTopK(data.topK ?? RAG_DEFAULTS.topK)
    setOpenAiUsage(data.openAiUsage)
  }

  useEffect(() => {
    void (async () => {
      try {
        await loadSettings()
      } catch {
        setError('No se pudo cargar la configuración.')
      } finally {
        setLoading(false)
      }
    })()
  }, [])

  async function handleSave(): Promise<void> {
    setSaving(true)
    setMessage(null)
    setError(null)
    if (!isProviderSelectable(selected, settings?.llmKeys ?? [])) {
      setError('El proveedor elegido no tiene una clave disponible. Elegí otro o cargá la clave abajo.')
      setSaving(false)
      return
    }
    try {
      const llmApiKeys: Partial<Record<LlmKeyProvider, string | null>> = {}
      for (const field of KEY_FIELDS) {
        if (clearKeys[field.id]) {
          llmApiKeys[field.id] = null
          continue
        }
        const value = keyInputs[field.id]?.trim()
        if (value) llmApiKeys[field.id] = value
      }

      const res = await fetch('/api/org/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          llmProvider: selected,
          similarityThreshold,
          topK,
          ...(Object.keys(llmApiKeys).length > 0 ? { llmApiKeys } : {}),
        }),
      })
      const payload = (await res.json()) as { error?: string; llmProvider?: LlmProvider }
      if (!res.ok) {
        setError(rateLimitedText(payload) ?? payload.error ?? 'No se pudo guardar.')
        return
      }
      setMessage('Configuración guardada.')
      setKeyInputs({})
      setClearKeys({})
      await loadSettings()
    } catch {
      setError('Error de red al guardar.')
    } finally {
      setSaving(false)
    }
  }

  async function handleTestProviders(): Promise<void> {
    setTesting(true)
    setError(null)
    try {
      const res = await fetch('/api/org/settings', { method: 'POST' })
      const payload = (await res.json()) as {
        health?: ProviderHealth[]
        openAiUsage?: OpenAiUsage | null
        error?: string
      }
      if (!res.ok) {
        setError(rateLimitedText(payload) ?? payload.error ?? 'No se pudo probar proveedores.')
        return
      }
      setHealth(payload.health ?? null)
      if (payload.openAiUsage) setOpenAiUsage(payload.openAiUsage)
      setMessage('Prueba de proveedores completada.')
    } catch {
      setError('Error de red al probar proveedores.')
    } finally {
      setTesting(false)
    }
  }

  function keyStatus(id: LlmKeyProvider): LlmKeyStatus | undefined {
    return settings?.llmKeys.find((k) => k.provider === id)
  }

  if (loading) {
    return <p className="text-sm text-alphi-inkmuted">Cargando ajustes…</p>
  }

  if (error && !settings) {
    return <p className="text-sm text-alphi-danger">{error}</p>
  }

  return (
    <div className="space-y-4">
      <div className="b-card p-5">
        <h2 className="text-b-h2 text-alphi-ink">Proveedor de IA (LLM)</h2>
        <p className="mt-1 text-xs text-alphi-inkmuted">
          Elegí qué motor usar para chat y specs. Las keys las cargás abajo — no hace falta programar.
        </p>

        <div className="mt-4 space-y-3">
          {PROVIDER_OPTIONS.map((opt) => {
            const selectable = isProviderSelectable(opt.value, settings?.llmKeys ?? [])
            const unavailable = !selectable
            return (
              <label
                key={opt.value}
                className={`flex gap-3 rounded-lg border p-3 transition-colors ${
                  unavailable ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
                } ${
                  selected === opt.value
                    ? 'border-alphi-accent bg-alphi-accenttint'
                    : 'border-alphi-line hover:border-alphi-accent'
                }`}
              >
                <input
                  type="radio"
                  name="llmProvider"
                  value={opt.value}
                  checked={selected === opt.value}
                  onChange={() => setSelected(opt.value)}
                  className="mt-1 accent-alphi-accent"
                  disabled={!canEdit || unavailable}
                />
                <span>
                  <span className="block text-sm font-medium text-alphi-ink">{opt.label}</span>
                  <span className="block text-xs text-alphi-inkmuted">
                    {unavailable ? `${providerUnavailableHint()} (${opt.description})` : opt.description}
                  </span>
                </span>
              </label>
            )
          })}
        </div>

        {settings && (
          <p className="mt-3 text-xs text-alphi-inkmuted">
            Proveedor en automático: {settings.autoChain.join(' → ')}. Las evoluciones y los informes de
            laboratorio van siempre a ese proveedor, cualquiera sea la elección de arriba.
          </p>
        )}
      </div>

      <div className="b-card p-5">
        <h2 className="text-b-h2 text-alphi-ink">Retrieval RAG</h2>
        <p className="mt-1 text-xs text-alphi-inkmuted">
          Ajustá cuántos fragmentos del protocolo se buscan y qué tan estricta es la similitud.
          Valores más altos en umbral = menos citas pero más precisas.
        </p>

        <div className="mt-4 space-y-5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="rag-threshold" className="text-sm font-medium text-alphi-ink">
                Umbral de similitud
              </label>
              <span className="text-xs font-mono tabular-nums text-alphi-inkmuted">{similarityThreshold.toFixed(2)}</span>
            </div>
            <input
              id="rag-threshold"
              type="range"
              min={0.05}
              max={0.95}
              step={0.05}
              value={similarityThreshold}
              disabled={!canEdit}
              onChange={(e) => setSimilarityThreshold(Number(e.target.value))}
              className="mt-2 w-full accent-alphi-accent"
            />
            <p className="mt-1 text-[11px] text-alphi-inkmuted">
              Rango 0.05–0.95 · default {RAG_DEFAULTS.similarityThreshold}
            </p>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="rag-topk" className="text-sm font-medium text-alphi-ink">
                Fragmentos máximos (top K)
              </label>
              <span className="text-xs font-mono tabular-nums text-alphi-inkmuted">{topK}</span>
            </div>
            <input
              id="rag-topk"
              type="range"
              min={1}
              max={20}
              step={1}
              value={topK}
              disabled={!canEdit}
              onChange={(e) => setTopK(Number(e.target.value))}
              className="mt-2 w-full accent-alphi-accent"
            />
            <p className="mt-1 text-[11px] text-alphi-inkmuted">
              Rango 1–20 · default {RAG_DEFAULTS.topK}
            </p>
          </div>
        </div>
      </div>

      <div className="b-card p-5">
        <h2 className="text-b-h2 text-alphi-ink">API keys de tu organización</h2>
        <p className="mt-1 text-xs text-alphi-inkmuted">
          Las keys que guardés acá aplican solo a tu org y tienen prioridad sobre las del servidor.
          Dejá el campo vacío para no cambiar una key existente. Marcá &quot;Quitar&quot; para volver a
          la key de plataforma.
        </p>

        <div className="mt-4 space-y-4">
          {KEY_FIELDS.map((field) => {
            const status = keyStatus(field.id)
            return (
              <div key={field.id} className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor={`key-${field.id}`} className="text-sm font-medium text-alphi-ink">
                    {field.label}
                  </label>
                  {status && (
                    <span className="text-[11px] text-alphi-inkmuted">
                      {status.configured
                        ? `${status.hint} (${status.source === 'org' ? 'tu org' : 'plataforma'})`
                        : 'Sin key'}
                    </span>
                  )}
                </div>
                <input
                  id={`key-${field.id}`}
                  type="password"
                  autoComplete="off"
                  disabled={!canEdit || clearKeys[field.id]}
                  placeholder={
                    status?.configured ? 'Nueva key (opcional)' : `Pegá tu ${field.env}`
                  }
                  value={keyInputs[field.id] ?? ''}
                  onChange={(e) =>
                    setKeyInputs((prev) => ({ ...prev, [field.id]: e.target.value }))
                  }
                  className="w-full rounded-lg border border-alphi-line bg-alphi-surface px-3 py-2 text-sm text-alphi-ink disabled:bg-alphi-disabledbg disabled:text-alphi-disabled focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus"
                />
                {status?.source === 'org' && canEdit && (
                  <label className="flex items-center gap-2 text-xs text-alphi-inkmuted">
                    <input
                      type="checkbox"
                      checked={Boolean(clearKeys[field.id])}
                      onChange={(e) =>
                        setClearKeys((prev) => ({ ...prev, [field.id]: e.target.checked }))
                      }
                    />
                    Quitar key de la org (usar plataforma)
                  </label>
                )}
              </div>
            )
          })}
        </div>
      </div>

      <div className="b-card p-5">
        <h2 className="text-b-h2 text-alphi-ink">Estado y uso</h2>
        <p className="mt-1 text-xs text-alphi-inkmuted">
          Ningún proveedor expone el saldo restante de forma confiable vía API. Mostramos gasto
          aproximado de OpenAI (mes actual) y el resultado de la última prueba de conexión.
        </p>

        {openAiUsage && (
          <div className="mt-3 rounded-lg bg-alphi-band px-3 py-2 text-xs">
            <p className="font-medium text-alphi-ink">OpenAI — {openAiUsage.periodLabel}</p>
            {openAiUsage.available && openAiUsage.monthToDateUsd !== null ? (
              <p className="text-alphi-inkmuted">
                Gasto acumulado: <strong className="text-alphi-ink">USD {openAiUsage.monthToDateUsd.toFixed(2)}</strong>
              </p>
            ) : (
              <p className="text-alphi-inkmuted">{openAiUsage.message ?? 'Uso no disponible vía API.'}</p>
            )}
            <a
              href={settings?.billingUrls?.openai ?? 'https://platform.openai.com/settings/organization/billing'}
              className="b-link"
              target="_blank"
              rel="noreferrer"
            >
              Ver billing en OpenAI →
            </a>
          </div>
        )}

        {health && (
          <ul className="mt-3 space-y-1 text-xs text-alphi-inkmuted">
            {health.map((h) => (
              <li key={h.provider}>
                <strong>{h.provider}</strong>: {HEALTH_LABELS[h.status]}
                {h.message ? ` — ${h.message.slice(0, 100)}` : ''}
              </li>
            ))}
          </ul>
        )}

        <button
          type="button"
          className="b-btn b-btn-m b-btn-secondary mt-3"
          disabled={testing || !canEdit}
          onClick={() => void handleTestProviders()}
        >
          {testing ? 'Probando…' : 'Probar conexión de proveedores'}
        </button>
      </div>

      <button
        type="button"
        className="b-btn b-btn-m b-btn-primary"
        disabled={saving || !canEdit}
        onClick={() => void handleSave()}
      >
        {saving ? 'Guardando…' : 'Guardar configuración'}
      </button>

      {message && <p className="text-xs text-alphi-accent" role="status">{message}</p>}
      {error && settings && <p className="text-xs text-alphi-danger" role="alert">{error}</p>}
    </div>
  )
}
