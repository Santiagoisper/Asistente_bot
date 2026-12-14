'use client'

import { useCallback, useEffect, useState } from 'react'
import type { ProcedureFilterView } from '../../lib/visitas/procedure-filter'

type EstadoVisita = 'done' | 'skipped' | 'pending'

interface FilaAvance {
  visit: { order: number; name: string; label: string | null; window: string; procedures: string[]; needsReview: boolean }
  state: EstadoVisita
  occurredOn: string | null
  recordId: string | null
  suggested: boolean
  /** Clasificación por paciente; null = la visita no tiene reglas y se muestra la lista completa. */
  filter: ProcedureFilterView | null
}

type Estado = { tipo: 'cargando' } | { tipo: 'oculto' } | { tipo: 'error'; mensaje: string } | { tipo: 'ok'; aprobado: boolean; filas: FilaAvance[] }

const diaHoy = () => new Date().toLocaleDateString('en-CA')
const diaLegible = (iso: string) => iso.split('-').reverse().join('/')

const MENSAJES: Record<string, string> = {
  already_done: 'Esa visita ya está registrada. Para corregirla, anulá primero el registro.',
  visit_not_in_schedule: 'Esa visita no figura en el cronograma del protocolo.',
  record_not_found: 'No se encontró ese registro.',
  already_voided: 'Ese registro ya estaba anulado.',
  invalid_body: 'Revisá los datos: el día y el motivo son obligatorios.',
}

/**
 * Visitas del paciente: el cronograma del protocolo con lo que ya se hizo, cuál toca ahora y cómo corregir un
 * registro equivocado (se anula con un motivo; nunca se borra). Quien no puede ver sujetos (403/404) no ve el bloque.
 */
export function VisitasDelParticipante({ studyId, subjectId }: { studyId: string; subjectId: string }) {
  const base = `/api/studies/${studyId}/subjects/${subjectId}/visitas`
  const [estado, setEstado] = useState<Estado>({ tipo: 'cargando' })
  const [aviso, setAviso] = useState<string | null>(null)
  const [trabajando, setTrabajando] = useState<string | null>(null)
  const [dia, setDia] = useState(diaHoy)
  const [anulando, setAnulando] = useState<string | null>(null)
  const [motivo, setMotivo] = useState('')

  const cargar = useCallback(async () => {
    try {
      const res = await fetch(base, { cache: 'no-store' })
      if (res.status === 403 || res.status === 404 || res.status === 503) return setEstado({ tipo: 'oculto' })
      if (!res.ok) return setEstado({ tipo: 'error', mensaje: 'No se pudo cargar el avance de visitas.' })
      const cuerpo = (await res.json()) as { approved: boolean; progress: FilaAvance[] }
      setEstado({ tipo: 'ok', aprobado: cuerpo.approved, filas: cuerpo.progress })
    } catch {
      setEstado({ tipo: 'error', mensaje: 'No se pudo cargar el avance de visitas.' })
    }
  }, [base])

  useEffect(() => {
    void cargar()
  }, [cargar])

  async function enviar(clave: string, url: string, cuerpo: unknown) {
    setTrabajando(clave)
    setAviso(null)
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) })
      if (res.status === 201) {
        setAnulando(null)
        setMotivo('')
        await cargar()
        return
      }
      const error = ((await res.json().catch(() => null)) as { error?: string } | null)?.error
      if (res.status === 429) setAviso('Demasiados intentos seguidos. Esperá un momento.')
      else if (error === 'visits_not_ready') setAviso('El registro de visitas todavía no está habilitado en esta instalación.')
      else if (res.status === 503) setAviso('Esta instalación no tiene configurado el cifrado de datos clínicos. No se guardó nada.')
      else setAviso((error && MENSAJES[error]) ?? 'No se pudo guardar. Probá de nuevo.')
      if (error === 'already_done' || error === 'already_voided') await cargar()
    } catch {
      setAviso('No se pudo guardar. Probá de nuevo.')
    } finally {
      setTrabajando(null)
    }
  }

  if (estado.tipo === 'oculto') return null

  return (
    <section aria-labelledby="visitas-titulo" className="mt-8 rounded-lg border border-alphi-line p-4">
      <h2 id="visitas-titulo" className="text-base font-semibold">
        Visitas del protocolo
      </h2>
      <p className="mt-1 text-sm text-alphi-inkmuted">Qué visita ya hizo este paciente y cuál le toca.</p>
      <details className="mt-1 text-sm text-alphi-inkmuted">
        <summary className="cursor-pointer text-alphi-accent">Cómo se corrige un registro</summary>
        <p className="mt-1">Una visita hecha no se repite: si se registró por error, se anula con un motivo y queda constancia.</p>
      </details>
      {aviso && (
        <p role="alert" className="mt-2 text-sm text-alphi-danger">
          {aviso}
        </p>
      )}
      {estado.tipo === 'cargando' && <p className="mt-3 text-sm">Cargando…</p>}
      {estado.tipo === 'error' && (
        <p role="alert" className="mt-3 text-sm text-alphi-danger">
          {estado.mensaje}
        </p>
      )}
      {estado.tipo === 'ok' && estado.filas.length === 0 && <p className="mt-3 text-sm">Este protocolo todavía no tiene un cronograma de visitas.</p>}
      {estado.tipo === 'ok' && estado.filas.length > 0 && (
        <>
          {!estado.aprobado && <p className="mt-2 text-sm text-alphi-inkmuted">El cronograma todavía no está aprobado: puede cambiar.</p>}
          <label className="mt-3 flex items-center gap-2 text-sm">
            Día de la visita
            <input type="date" value={dia} max={diaHoy()} onChange={(e) => setDia(e.target.value)} className="rounded border border-alphi-line px-2 py-1" />
          </label>
          <ul className="mt-3 divide-alphi-linesoft divide-y">
            {estado.filas.map((f) => (
              <li key={f.visit.name} className="py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <span className="font-medium">{f.visit.name}</span>
                    {f.visit.label ? <span className="text-alphi-inkmuted"> · {f.visit.label}</span> : null}
                    <span className="text-alphi-inkmuted"> · ventana {f.visit.window}</span>
                  </div>
                  {f.state === 'done' && (
                    <span className="flex items-center gap-3">
                      <span>Hecha el {f.occurredOn ? diaLegible(f.occurredOn) : '—'}</span>
                      <button type="button" className="b-btn b-btn-s b-btn-secondary" onClick={() => setAnulando(anulando === f.recordId ? null : f.recordId)}>
                        Anular
                      </button>
                    </span>
                  )}
                  {f.state !== 'done' && (
                    <span className="flex items-center gap-3">
                      {f.suggested && <strong>Le toca esta</strong>}
                      {f.state === 'skipped' && <span className="text-alphi-danger">Omitida (hay una posterior hecha)</span>}
                      <button
                        type="button"
                        className="b-btn b-btn-s b-btn-secondary"
                        disabled={trabajando !== null || !dia}
                        onClick={() => void enviar(f.visit.name, base, { visitName: f.visit.name, occurredOn: dia })}
                      >
                        {trabajando === f.visit.name ? 'Guardando…' : 'Marcar como hecha'}
                      </button>
                    </span>
                  )}
                </div>
                {f.visit.procedures.length > 0 && (
                  <details className="mt-1 text-alphi-inkmuted" open={f.suggested}>
                    <summary className="cursor-pointer text-alphi-accent">
                      {f.filter
                        ? `Le corresponden ${f.filter.corresponds.length + f.filter.needsReview.length} de ${f.visit.procedures.length}`
                        : `${f.visit.procedures.length} ${f.visit.procedures.length === 1 ? 'procedimiento' : 'procedimientos'}`}
                    </summary>
                    {!f.filter ? (
                      <ul className="mt-1 list-disc pl-5">
                        {f.visit.procedures.map((p, i) => (
                          <li key={`${i}-${p}`}>{p}</li>
                        ))}
                      </ul>
                    ) : (
                      <div className="mt-1 space-y-2">
                        {f.filter.corresponds.length > 0 && (
                          <ul className="list-disc pl-5">
                            {f.filter.corresponds.map((p) => (
                              <li key={p}>{p}</li>
                            ))}
                          </ul>
                        )}
                        {f.filter.needsReview.length > 0 && (
                          <div className="rounded-md border border-alphi-warning/40 bg-alphi-warningsoft px-2.5 py-2 text-xs">
                            <p className="font-semibold text-alphi-warning">
                              Falta decidir {f.filter.needsReview.length === 1 ? 'uno' : `${f.filter.needsReview.length}`}
                            </p>
                            <ul className="mt-1 space-y-1">
                              {f.filter.needsReview.map((item) => (
                                <li key={item.procedure} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                  <span className="text-alphi-ink">{item.procedure}</span>
                                  <span className="text-alphi-inkmuted">falta cargar {item.missingLabel} para decidir</span>
                                </li>
                              ))}
                            </ul>
                            <a href="#datos-del-participante" className="mt-1.5 inline-block font-semibold text-alphi-accent underline-offset-2 hover:underline">
                              Cargar datos del participante →
                            </a>
                          </div>
                        )}
                        {f.filter.notCorresponds.length > 0 && (
                          <details className="text-xs">
                            <summary className="cursor-pointer text-alphi-inkmuted">
                              No corresponden a este paciente ({f.filter.notCorresponds.length})
                            </summary>
                            <ul className="mt-1 space-y-1 pl-4">
                              {f.filter.notCorresponds.map((item) => (
                                <li key={item.procedure} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                  <span className="text-alphi-inkmuted line-through decoration-alphi-inkmuted/50">{item.procedure}</span>
                                  <span className="rounded-sm bg-alphi-band px-1.5 py-0.5 text-b-help text-alphi-inkmuted">{item.reason}</span>
                                </li>
                              ))}
                            </ul>
                            <p className="mt-1 text-b-help text-alphi-inkmuted">
                              Si un dato del participante está mal cargado, corregilo arriba y estos procedimientos se recalculan.
                            </p>
                          </details>
                        )}
                      </div>
                    )}
                  </details>
                )}
                {f.state === 'done' && f.recordId !== null && anulando === f.recordId && (
                  <div className="mt-2 flex flex-col gap-2">
                    <label className="text-sm">
                      Motivo de la anulación (sin datos del paciente)
                      <textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={2} maxLength={500} className="mt-1 w-full rounded border border-alphi-line px-2 py-1" />
                    </label>
                    <div>
                      <button
                        type="button"
                        className="b-btn b-btn-s b-btn-secondary"
                        disabled={trabajando !== null || motivo.trim().length < 5}
                        onClick={() => void enviar(`anular-${f.recordId}`, `${base}/anular`, { recordId: f.recordId, reason: motivo.trim() })}
                      >
                        {trabajando === `anular-${f.recordId}` ? 'Anulando…' : 'Confirmar anulación'}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
