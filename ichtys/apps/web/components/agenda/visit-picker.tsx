'use client'

import { useEffect, useState } from 'react'
import { pickerVisitsFrom, repeatedVisit, suggestedVisitName, type PickerVisit } from '../../lib/visitas/agenda-picker'

const diaLegible = (iso: string) => iso.split('-').reverse().join('/')

/**
 * Al agendar un turno de visita para un sujeto: muestra qué visita del cronograma le toca, deja elegir otra
 * y no deja repetir una ya hecha. Si no hay cronograma (o no se puede cargar) no muestra nada: el turno se
 * agenda como siempre, escribiendo el nombre.
 */
export function VisitPicker({ studyId, subjectId, title, onPick, onRepeated }: { studyId: string; subjectId: string; title: string; onPick: (name: string) => void; onRepeated: (repeated: boolean) => void }) {
  const [visits, setVisits] = useState<PickerVisit[]>([])

  useEffect(() => {
    const controller = new AbortController()
    setVisits([])
    fetch(`/api/studies/${studyId}/subjects/${subjectId}/visitas`, { cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        const list = res.ok ? pickerVisitsFrom(await res.json().catch(() => null)) : []
        setVisits(list)
        const next = suggestedVisitName(list)
        if (next) onPick(next)
      })
      .catch(() => undefined)
    return () => controller.abort()
    // onPick cambia en cada render del tablero; solo importa recargar al cambiar de sujeto.
  }, [studyId, subjectId])

  const repeated = repeatedVisit(visits, title)
  const isRepeated = repeated !== null
  useEffect(() => {
    onRepeated(isRepeated)
    return () => onRepeated(false)
  }, [isRepeated])

  if (visits.length === 0) return null
  return (
    <div className="flex flex-col gap-2 text-sm" aria-live="polite">
      <label className="flex flex-col gap-1">
        <span className="font-semibold text-alphi-ink">Visita del protocolo</span>
        <select
          value={visits.some((v) => v.name === title) ? title : ''}
          onChange={(e) => e.target.value && onPick(e.target.value)}
          className="rounded border border-alphi-line bg-alphi-surface px-2 py-2"
        >
          <option value="">Elegí una visita…</option>
          {visits.map((v) => (
            <option key={v.name} value={v.name} disabled={v.state === 'done'}>
              {v.name}
              {v.suggested ? ' · le toca' : ''}
              {v.state === 'done' ? ` · hecha${v.occurredOn ? ` el ${diaLegible(v.occurredOn)}` : ''}` : ''}
              {v.state === 'skipped' ? ' · omitida' : ''}
            </option>
          ))}
        </select>
      </label>
      {repeated ? (
        <span role="alert" className="font-semibold text-alphi-danger">
          {repeated.name} ya se hizo{repeated.occurredOn ? ` el ${diaLegible(repeated.occurredOn)}` : ''} y no se repite. Elegí la que sigue.
        </span>
      ) : null}
    </div>
  )
}
