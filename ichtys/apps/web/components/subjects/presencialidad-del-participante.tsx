'use client'

import { useCallback, useEffect, useState } from 'react'
import { formatDateTime } from '../../lib/os/date-time'
import type { PresenceMomentView, PresenceView } from '../../lib/phone-links/presence-view'

/**
 * Tarjeta «Presencialidad» de la ficha del sujeto (D26). Muestra la evidencia
 * de ubicación guardada en los dos momentos (constancia del paciente e inicio
 * del dictado) como un veredicto legible. Tres estados honestos: verificado,
 * sin dato (con motivo) y «a revisar» — que las ubicaciones estén lejos es una
 * ALERTA para que una persona mire, jamás la conclusión «no presencial».
 * Sin coordenadas en pantalla: la API solo trae veredicto, distancia
 * aproximada, motivos y horas.
 */

type Estado = { tipo: 'cargando' } | { tipo: 'oculto' } | { tipo: 'error'; mensaje: string } | { tipo: 'ok'; view: PresenceView }

const VEREDICTOS: Record<
  PresenceView['verdict'],
  { chip: string; icono: string; titulo: string; detalle: string }
> = {
  verified: {
    chip: 'bg-alphi-successsoft text-alphi-success border-alphi-success/40',
    icono: '✓',
    titulo: 'Presencial verificado',
    detalle: 'Las dos ubicaciones coinciden: la constancia y el dictado se dieron en el mismo lugar.',
  },
  review: {
    chip: 'bg-alphi-warningsoft text-alphi-warning border-alphi-warning/40',
    icono: '!',
    titulo: 'A revisar',
    detalle: 'Las dos ubicaciones quedaron lejos entre sí. No significa que haya sido a distancia: revisalo antes de darlo por verificado.',
  },
  no_data: {
    chip: 'bg-alphi-band text-alphi-inkmuted border-alphi-linesoft',
    icono: '—',
    titulo: 'Sin dato',
    detalle: 'Todavía no hay suficiente evidencia: falta el dato, y eso no dice nada sobre cómo se hizo la visita.',
  },
}

/** Qué lado falta, en palabras. */
const FALTA: Record<'consent' | 'recording' | 'both', string> = {
  consent: 'falta la ubicación de la constancia del paciente',
  recording: 'falta la ubicación del inicio del dictado',
  both: 'todavía no hay ubicaciones registradas',
}

/** Motivo legible de una toma sin posición. */
const MOTIVO: Record<PresenceMomentView['result'], string> = {
  position: 'ubicación registrada',
  denied: 'permiso denegado',
  no_signal: 'sin señal',
  unsupported: 'navegador no compatible',
  unreadable: 'no se pudo leer la evidencia guardada',
  not_registered: 'aún no registrado',
}

const MOMENTOS: Array<{ clave: 'consent' | 'recording'; nombre: string }> = [
  { clave: 'consent', nombre: 'Constancia del paciente' },
  { clave: 'recording', nombre: 'Inicio del dictado' },
]

/** «~85 m» o «~1,2 km»: distancia aproximada en palabras simples. */
function distanciaLegible(metros: number): string {
  if (metros < 1000) return `~${metros} m`
  return `~${(metros / 1000).toFixed(1).replace('.', ',')} km`
}

export function PresencialidadDelParticipante({ studyId, subjectId, timeZone }: { studyId: string; subjectId: string; timeZone: string }) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'cargando' })

  const cargar = useCallback(async () => {
    try {
      const res = await fetch(`/api/studies/${studyId}/subjects/${subjectId}/presencialidad`, { cache: 'no-store' })
      // Quien no ve la ficha no ve esta tarjeta; sin tabla o sin cifrado, se oculta sin ruido.
      if (res.status === 403 || res.status === 404 || res.status === 503) return setEstado({ tipo: 'oculto' })
      if (!res.ok) return setEstado({ tipo: 'error', mensaje: 'No se pudo cargar la presencialidad.' })
      setEstado({ tipo: 'ok', view: (await res.json()) as PresenceView })
    } catch {
      setEstado({ tipo: 'error', mensaje: 'No se pudo cargar la presencialidad.' })
    }
  }, [studyId, subjectId])

  useEffect(() => {
    void cargar()
  }, [cargar])

  if (estado.tipo === 'oculto') return null

  return (
    <section aria-labelledby="presencialidad-titulo" className="mt-8 rounded-lg border border-alphi-line p-4">
      <h2 id="presencialidad-titulo" className="text-base font-semibold">
        Presencialidad
      </h2>
      <p className="mt-1 text-sm text-alphi-inkmuted">Evidencia de que la constancia y el dictado se dieron en persona.</p>

      {estado.tipo === 'cargando' && <p className="mt-3 text-sm">Cargando…</p>}
      {estado.tipo === 'error' && (
        <p role="alert" className="mt-3 text-sm text-alphi-danger">
          {estado.mensaje}
        </p>
      )}
      {estado.tipo === 'ok' && (
        (() => {
          const { view } = estado
          const veredicto = VEREDICTOS[view.verdict]
          // «Sin dato» se explica con el motivo legible del lado que falta (o del
          // primero con motivo, si faltan ambos). Nunca «no presencial».
          const momentoFaltante =
            view.missing === 'consent' || view.missing === 'recording'
              ? view.moments[view.missing]
              : view.missing === 'both' && view.moments.consent.result !== 'not_registered'
                ? view.moments.consent
                : view.missing === 'both' && view.moments.recording.result !== 'not_registered'
                  ? view.moments.recording
                  : null
          const motivoFalta =
            view.missing === null ? null : `Motivo: ${FALTA[view.missing]}${momentoFaltante ? ` — ${MOTIVO[momentoFaltante.result]}` : ''}`
          return (
            <div className="mt-3 space-y-3">
              <p className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm font-semibold ${veredicto.chip}`}>
                <span aria-hidden="true">{veredicto.icono}</span>
                {veredicto.titulo}
              </p>
              <p className="text-sm text-alphi-inkmuted">{veredicto.detalle}</p>

              {motivoFalta !== null && <p className="text-sm">{motivoFalta}</p>}

              {view.distanceM !== null && view.thresholdM !== null && (
                <p className="text-sm text-alphi-inkmuted">
                  Ubicaciones a {distanciaLegible(view.distanceM)} entre sí, con un margen de {distanciaLegible(view.thresholdM)}.
                </p>
              )}

              <ul className="divide-alphi-linesoft divide-y">
                {MOMENTOS.map(({ clave, nombre }) => {
                  const momento = view.moments[clave]
                  return (
                    <li key={clave} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5 text-sm">
                      <span className="font-medium">{nombre}</span>
                      <span className="text-alphi-inkmuted">
                        {momento.registered && momento.takenAt !== null ? formatDateTime(momento.takenAt, timeZone) : '—'} · {MOTIVO[momento.result]}
                      </span>
                    </li>
                  )
                })}
              </ul>

              <details className="text-sm text-alphi-inkmuted">
                <summary className="cursor-pointer text-alphi-accent">Cómo se lee esto</summary>
                <p className="mt-1">
                  Se guarda la ubicación al momento de aceptar la constancia y al empezar a grabar el dictado, siempre con permiso y solo como
                  evidencia. Las coordenadas no se muestran ni se comparten: de cada toma queda la hora y si hubo ubicación.
                </p>
              </details>
              <p className="text-xs text-alphi-inkmuted">Es evidencia de apoyo, no una verificación legal.</p>
            </div>
          )
        })()
      )}
    </section>
  )
}
