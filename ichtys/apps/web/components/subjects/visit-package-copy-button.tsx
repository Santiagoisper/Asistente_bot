'use client'

import { useState } from 'react'

interface VisitPackageCopyButtonProps {
  studyId: string
  subjectId: string
  /** Hay al menos una evolución vigente guardada: sin eso no hay paquete que copiar. */
  hasSavedEvolution: boolean
}

type CopyState = 'idle' | 'busy' | 'done' | 'error'

/**
 * «Copiar paquete de visita» (ADR paquete-de-visita-salida-hce.md, nivel A): deja
 * en el portapapeles el texto listo para pegar en la historia clínica del centro.
 *
 * El paquete LO ARMA EL SERVIDOR: este componente solo lo pide y copia la
 * respuesta tal cual — acá no entra nada del armado, ni el modelo ni la
 * plantilla del dictado. El texto ya llega con su cabecera de copia de trabajo:
 * la fuente es la historia clínica del centro, y quien pega decide qué queda.
 *
 * Estados en lenguaje simple: copiando, copiado, o no se pudo. Sin evolución
 * guardada no hay paquete: el botón queda deshabilitado y el motivo a la vista.
 */
export function VisitPackageCopyButton({ studyId, subjectId, hasSavedEvolution }: VisitPackageCopyButtonProps) {
  const [state, setState] = useState<CopyState>('idle')

  async function handleCopy() {
    if (!hasSavedEvolution || state === 'busy') return
    setState('busy')
    try {
      const res = await fetch(`/api/studies/${studyId}/subjects/${subjectId}/visit-package`)
      if (!res.ok) throw new Error('request_failed')
      const data = (await res.json()) as { text?: unknown }
      // Lo que se copia es texto clínico: si no llegó texto, no se copia nada.
      if (typeof data.text !== 'string' || data.text.length === 0) throw new Error('bad_response')
      await navigator.clipboard.writeText(data.text)
      setState('done')
    } catch {
      setState('error')
    }
  }

  const label =
    state === 'busy' ? 'Copiando…' : state === 'done' ? 'Copiado ✓' : 'Copiar paquete de visita'

  return (
    <div className="flex max-w-xs flex-col items-end gap-1 text-right">
      <button
        type="button"
        onClick={() => void handleCopy()}
        disabled={!hasSavedEvolution || state === 'busy'}
        className="b-btn b-btn-s b-btn-secondary whitespace-nowrap text-sm"
      >
        {label}
      </button>
      {!hasSavedEvolution ? (
        <p className="text-xs text-alphi-inkmuted">Guardá una evolución para armar el paquete de visita.</p>
      ) : state === 'done' ? (
        <p role="status" className="text-xs font-medium text-alphi-success">
          Ya está en el portapapeles: pegalo en la historia clínica del centro.
        </p>
      ) : state === 'error' ? (
        <p role="alert" className="text-xs font-medium text-alphi-danger">
          No se pudo copiar el paquete. Probá de nuevo en un momento.
        </p>
      ) : (
        <p className="text-xs text-alphi-inkmuted">La historia clínica del centro sigue siendo la fuente: esto es una copia de trabajo.</p>
      )}
    </div>
  )
}
