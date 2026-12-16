'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { createSubjectError, subjectCodeProblem } from '../../lib/labs/upload-form-state'

export interface SubjectListItem {
  id: string
  subjectCode: string
  status: string
  createdAt: string
}

interface SubjectsClientProps {
  studyId: string
}

const STATUS_LABELS: Record<string, string> = {
  screening: 'Screening',
  enrolled: 'Incluido',
  screen_failed: 'Screen fail',
  withdrawn: 'Retirado',
  completed: 'Completado',
}

export default function SubjectsClient({ studyId }: SubjectsClientProps) {
  const [subjects, setSubjects] = useState<SubjectListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [newCode, setNewCode] = useState('')
  const [creating, setCreating] = useState(false)
  // Último sujeto creado: ofrece el salto directo a dictar, que vive en su ficha.
  const [created, setCreated] = useState<{ id: string; code: string } | null>(null)

  const loadSubjects = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/studies/${studyId}/subjects`)
      if (res.status === 403) {
        setError('Tu rol no tiene acceso a datos de sujetos (PHI).')
        return
      }
      if (res.status === 503) {
        setError('Esta instalación no tiene configurado el cifrado de datos clínicos. Avisá a quien administra la plataforma.')
        return
      }
      if (!res.ok) throw new Error('fetch_failed')
      const data = (await res.json()) as SubjectListItem[]
      setSubjects(data)
    } catch {
      setError('No se pudo cargar la lista de sujetos.')
    } finally {
      setLoading(false)
    }
  }, [studyId])

  useEffect(() => {
    void loadSubjects()
  }, [loadSubjects])

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    if (!newCode.trim()) return
    // Misma regla que el servidor: se dice qué está mal antes de pedir nada.
    const problem = subjectCodeProblem(newCode.trim())
    if (problem) {
      setError(problem)
      return
    }
    setCreating(true)
    setError(null)
    try {
      const res = await fetch(`/api/studies/${studyId}/subjects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subjectCode: newCode.trim() }),
      })
      if (res.status === 409) {
        setError('Ese código de sujeto ya existe en el estudio.')
        return
      }
      if (res.status === 503) {
        setError('Esta instalación no tiene configurado el cifrado de datos clínicos. No se guardó nada. Avisá a quien administra la plataforma.')
        return
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: unknown } | null
        setError(createSubjectError(res.status, body?.error))
        return
      }
      // El alta devuelve el sujeto creado; con su id ofrecemos «Dictar ahora» hacia la ficha.
      const body = (await res.json().catch(() => null)) as { id?: unknown; subjectCode?: unknown } | null
      setNewCode('')
      if (body && typeof body.id === 'string' && typeof body.subjectCode === 'string') {
        setCreated({ id: body.id, code: body.subjectCode })
      }
      await loadSubjects()
    } catch {
      setError('No se pudo crear el sujeto.')
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-b-h2 text-alphi-ink">Sujetos del estudio</h2>
        <p className="mt-1 text-sm text-alphi-inkmuted">
          Pseudonimizados (código de sujeto). Evoluciones clínicas cifradas at-rest.
        </p>
      </div>

      <div className="rounded-lg border border-alphi-warning/40 bg-alphi-warningsoft px-4 py-3">
        <p className="text-xs leading-relaxed text-alphi-ink">
          <strong className="text-alphi-warning">Datos identificables:</strong>{' '}
          no incluyas nombre, DNI ni teléfono en las evoluciones. Cada sujeto se identifica solo por su código.
        </p>
      </div>

      <form onSubmit={handleCreate} className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="subjectCode" className="text-b-label mb-1 block text-alphi-ink">
            Nuevo código de sujeto
          </label>
          <input
            id="subjectCode"
            type="text"
            value={newCode}
            onChange={(e) => setNewCode(e.target.value.toUpperCase())}
            placeholder="GZBO-001"
            className="rounded-lg border border-alphi-line bg-alphi-surface px-3 py-2 font-mono text-sm text-alphi-ink focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus"
            maxLength={32}
          />
        </div>
        <button type="submit" disabled={creating || !newCode.trim()} className="b-btn b-btn-primary">
          {creating ? 'Creando…' : 'Agregar sujeto'}
        </button>
      </form>

      {error && (
        <p role="alert" className="b-alert b-alert-danger px-4 py-2 text-sm text-alphi-danger">
          {error}
        </p>
      )}

      {created ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-alphi-accent/40 bg-alphi-accenttint px-4 py-3">
          <p className="text-sm text-alphi-ink">
            Paciente <span className="font-mono font-semibold">{created.code}</span> creado. ¿Querés dictarle ahora?
          </p>
          <Link
            href={`/studies/${studyId}/subjects/${created.id}`}
            className="b-btn b-btn-m b-btn-primary focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus"
          >
            Dictar ahora
          </Link>
        </div>
      ) : null}

      {loading ? (
        <p className="text-sm text-alphi-inkmuted">Cargando sujetos…</p>
      ) : subjects.length === 0 ? (
        <p className="text-sm text-alphi-inkmuted">No hay sujetos registrados. Creá el primero arriba.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-alphi-line">
          <table className="b-table w-full min-w-[480px] text-sm">
            <thead>
              <tr>
                <th>Código</th>
                <th>Estado</th>
                <th>Alta</th>
                <th />
              </tr>
            </thead>
            <tbody className="divide-y divide-alphi-linesoft bg-alphi-surface">
              {subjects.map((s) => (
                <tr key={s.id} className="hover:bg-alphi-band">
                  <td className="px-4 py-3 font-mono font-semibold text-alphi-ink">{s.subjectCode}</td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center rounded-full border border-alphi-line bg-alphi-band px-2.5 py-0.5 text-xs font-semibold text-alphi-inkmuted">{STATUS_LABELS[s.status] ?? s.status}</span>
                  </td>
                  <td className="px-4 py-3 text-alphi-inkmuted">
                    {new Date(s.createdAt).toLocaleDateString('es-AR')}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/studies/${studyId}/subjects/${s.id}`}
                      className="b-btn b-btn-secondary px-3 py-1 text-xs"
                    >
                      Evolución
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
