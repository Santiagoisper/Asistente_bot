'use client'

import { useRouter } from 'next/navigation'
import React, { useState } from 'react'

export function CreateStudyForm() {
  const router = useRouter()
  const [name, setName] = useState('')
  const [protocolNumber, setProtocolNumber] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim()) return
    setLoading(true)
    setError(null)

    try {
      const res = await fetch('/api/studies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          protocolNumber: protocolNumber.trim() || undefined,
        }),
      })
      if (!res.ok) {
        const detail = res.status === 401
          ? 'Sesión expirada. Volvé a iniciar sesión.'
          : res.status === 403 || res.status === 404
            ? 'No tenés permiso para crear estudios en esta organización.'
            : res.status === 429
              ? 'Hiciste muchos cambios seguidos. Esperá un minuto e intentá de nuevo.'
              : res.status >= 500
                ? 'No se pudo crear el estudio por un problema del servidor. Intentá de nuevo en unos minutos.'
                : 'No se pudo crear el estudio. Revisá los datos e intentá de nuevo.'
        setError(detail)
        return
      }
      const study = (await res.json()) as { id: string }
      router.push(`/studies/${study.id}/documents`)
      router.refresh()
    } catch (err) {
      console.error('[CreateStudyForm]', err)
      setError('No se pudo conectar con el servidor. Revisá tu conexión e intentá de nuevo.')
    } finally {
      setLoading(false)
    }
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="b-btn b-btn-primary">
        + Nuevo estudio
      </button>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="b-card space-y-3 p-4">
      <h2 className="text-sm font-semibold text-alphi-ink">Nuevo estudio</h2>

      <div className="space-y-1">
        <label htmlFor="study-name" className="text-b-label text-alphi-ink">
          Nombre *
        </label>
        <input
          id="study-name"
          type="text"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Ej: Estudio de tirzepatida fase 3"
          className="min-h-11 w-full rounded-lg border border-alphi-line bg-alphi-surface px-3 text-sm text-alphi-ink focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus"
        />
      </div>

      <div className="space-y-1">
        <label htmlFor="protocol-number" className="text-b-label text-alphi-ink">
          Número de protocolo (opcional)
        </label>
        <input
          id="protocol-number"
          type="text"
          value={protocolNumber}
          onChange={(e) => setProtocolNumber(e.target.value)}
          placeholder="Ej: J1I-MC-GZBP"
          className="min-h-11 w-full rounded-lg border border-alphi-line bg-alphi-surface px-3 text-sm text-alphi-ink focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus"
        />
      </div>

      {error && <p className="text-xs text-alphi-danger" role="alert">{error}</p>}

      <div className="flex gap-2">
        <button
          type="submit"
          disabled={loading || !name.trim()}
          className="b-btn b-btn-primary disabled:cursor-not-allowed disabled:opacity-40"
        >
          {loading ? 'Creando...' : 'Crear y subir documentos'}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="b-btn b-btn-secondary">
          Cancelar
        </button>
      </div>
    </form>
  )
}
