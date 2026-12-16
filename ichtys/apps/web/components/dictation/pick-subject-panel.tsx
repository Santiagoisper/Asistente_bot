'use client'

import { useId, useMemo, useState } from 'react'

/** Un paciente alcanzable para dictar; solo códigos, nunca datos personales. */
export interface PickSubjectItem {
  subjectId: string
  studyId: string
  subjectCode: string
  studyName: string
}

/** Cuántos resultados se dibujan a la vez; el resto se afina escribiendo. */
const VISIBLE_RESULTS = 50

/** Chips de protocolo solo cuando el filtro aporta algo: más de uno y pocos para elegir. */
function protocolChips(items: PickSubjectItem[]): string[] {
  const unique = Array.from(new Set(items.map((item) => item.studyName))).sort((a, b) => a.localeCompare(b, 'es'))
  return unique.length > 1 && unique.length <= 8 ? unique : []
}

/**
 * Buscador de pacientes para /dictado. Recibe la lista completa del alcance (ya filtrada por
 * organización y alcance en el servidor) y filtra en el navegador por código o protocolo; cada
 * resultado es un link a la ficha del sujeto, donde vive el panel de dictado.
 */
export function PickSubjectPanel({ subjects }: { subjects: PickSubjectItem[] }) {
  const listId = useId()
  const [query, setQuery] = useState('')
  const [protocol, setProtocol] = useState<string | null>(null)
  const chips = useMemo(() => protocolChips(subjects), [subjects])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return subjects.filter((item) => {
      if (protocol !== null && item.studyName !== protocol) return false
      if (!q) return true
      return item.subjectCode.toLowerCase().includes(q) || item.studyName.toLowerCase().includes(q)
    })
  }, [subjects, query, protocol])

  const visible = filtered.slice(0, VISIBLE_RESULTS)
  const rest = filtered.length - visible.length

  return (
    <div className="flex flex-col gap-2">
      <input
        type="search"
        aria-label="Buscar paciente por código o protocolo"
        aria-controls={listId}
        placeholder="Código de sujeto o protocolo…"
        autoComplete="off"
        spellCheck={false}
        className="min-h-11 w-full rounded-lg border border-alphi-line bg-alphi-surface px-3 text-sm text-alphi-ink focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />

      {chips.length > 0 ? (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar por protocolo">
          {chips.map((name) => {
            // Chip visual de 32 px con área tocable de 44 (canon de comodidad): el ::before
            // expande 6 px arriba y abajo sin engordar la píldora que se ve.
            const active = protocol === name
            return (
              <button
                key={name}
                type="button"
                aria-pressed={active}
                className={`relative inline-flex min-h-8 items-center rounded-full border px-3 text-xs font-semibold before:absolute before:-inset-y-1.5 before:inset-x-0 before:rounded-full before:content-[''] focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus ${
                  active ? 'border-alphi-accent bg-alphi-accenttint text-alphi-accent' : 'border-alphi-line bg-alphi-band text-alphi-inkmuted hover:text-alphi-ink'
                }`}
                onClick={() => setProtocol(active ? null : name)}
              >
                {name}
              </button>
            )
          })}
        </div>
      ) : null}

      <ol id={listId} className="flex max-h-72 flex-col overflow-auto rounded-xl border border-alphi-line">
        {filtered.length === 0 ? (
          <li className="flex flex-wrap items-center justify-between gap-2 px-3 py-4 text-sm text-alphi-inkmuted">
            <span>Ningún paciente coincide con la búsqueda.</span>
            {query !== '' || protocol !== null ? (
              <button
                type="button"
                className="min-h-11 rounded-lg px-2 text-sm font-semibold text-alphi-accent hover:bg-alphi-accenttint focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus"
                onClick={() => {
                  setQuery('')
                  setProtocol(null)
                }}
              >
                Limpiar búsqueda
              </button>
            ) : null}
          </li>
        ) : (
          visible.map((item) => (
            <li key={item.subjectId} className="border-alphi-linesoft first:border-t-0 border-t">
              <a
                href={`/studies/${item.studyId}/subjects/${item.subjectId}`}
                className="flex min-h-11 items-center gap-3 px-3 py-2 hover:bg-alphi-band focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-alphi-focus"
              >
                <span className="shrink-0 font-mono text-[15px] font-semibold text-alphi-ink">{item.subjectCode}</span>
                <span className="min-w-0 truncate text-sm text-alphi-inkmuted">{item.studyName}</span>
              </a>
            </li>
          ))
        )}
      </ol>

      {rest > 0 ? <p className="text-sm text-alphi-inkmuted">Se muestran {VISIBLE_RESULTS} de {filtered.length}. Seguí escribiendo para afinar.</p> : null}
    </div>
  )
}
