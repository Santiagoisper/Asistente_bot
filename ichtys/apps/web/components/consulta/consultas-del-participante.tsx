'use client'

import { useCallback, useEffect, useState } from 'react'
import { formatDateTime } from '../../lib/os/date-time'

interface ConsultaDeLista {
  id: string
  createdAt: string
  esAutor: boolean
  aprobada: boolean
}

type Estado = { tipo: 'cargando' } | { tipo: 'oculto' } | { tipo: 'error'; mensaje: string } | { tipo: 'ok'; consultas: ConsultaDeLista[] }

/**
 * Consultas asistidas del participante (PROTOTIPO). Lista las que existen y permite crear una
 * consulta SIMULADA (conversación inventada, sin audio de nadie) para probar el recorrido.
 * Quien no puede redactar notas clínicas (403) no ve el bloque.
 */
export function ConsultasDelParticipante({ studyId, subjectId, timeZone }: { studyId: string; subjectId: string; timeZone: string }) {
  const base = `/api/studies/${studyId}/subjects/${subjectId}/consultas`
  const [estado, setEstado] = useState<Estado>({ tipo: 'cargando' })
  const [creando, setCreando] = useState(false)
  const [avisoCrear, setAvisoCrear] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    try {
      const res = await fetch(base, { cache: 'no-store' })
      if (res.status === 403 || res.status === 404) return setEstado({ tipo: 'oculto' })
      if (!res.ok) return setEstado({ tipo: 'error', mensaje: 'No se pudieron cargar las consultas.' })
      const cuerpo = (await res.json()) as { consultas: ConsultaDeLista[] }
      setEstado({ tipo: 'ok', consultas: cuerpo.consultas })
    } catch {
      setEstado({ tipo: 'error', mensaje: 'No se pudieron cargar las consultas.' })
    }
  }, [base])

  useEffect(() => {
    void cargar()
  }, [cargar])

  async function crear() {
    setCreando(true)
    setAvisoCrear(null)
    try {
      const res = await fetch(base, { method: 'POST' })
      if (res.status === 503) setAvisoCrear('Esta instalación no tiene configurado el cifrado de datos clínicos. No se guardó nada.')
      else if (res.status === 429) setAvisoCrear('Demasiados intentos seguidos. Esperá un momento.')
      else if (res.status !== 201) setAvisoCrear('No se pudo crear la consulta de prueba.')
      else await cargar()
    } catch {
      setAvisoCrear('No se pudo crear la consulta de prueba.')
    } finally {
      setCreando(false)
    }
  }

  if (estado.tipo === 'oculto') return null

  return (
    <section aria-labelledby="consultas-titulo" className="mt-8 rounded-lg border border-alphi-border p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 id="consultas-titulo" className="text-base font-semibold">
          Consulta asistida (prototipo)
        </h2>
        <button type="button" onClick={() => void crear()} disabled={creando} className="rounded-md border px-3 py-1.5 text-sm disabled:opacity-50">
          {creando ? 'Creando…' : 'Crear consulta de prueba'}
        </button>
      </div>
      <p className="mt-1 text-sm text-alphi-muted">
        La consulta de prueba es una conversación inventada: no hay audio de nadie. Sirve para probar cómo se revisa y se aprueba la nota.
      </p>
      {avisoCrear && (
        <p role="alert" className="mt-2 text-sm text-alphi-rose">
          {avisoCrear}
        </p>
      )}
      {estado.tipo === 'cargando' && <p className="mt-3 text-sm">Cargando…</p>}
      {estado.tipo === 'error' && (
        <p role="alert" className="mt-3 text-sm text-alphi-rose">
          {estado.mensaje}
        </p>
      )}
      {estado.tipo === 'ok' && estado.consultas.length === 0 && <p className="mt-3 text-sm">Todavía no hay consultas.</p>}
      {estado.tipo === 'ok' && estado.consultas.length > 0 && (
        <ul className="mt-3 divide-y">
          {estado.consultas.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <a className="underline" href={`/studies/${studyId}/subjects/${subjectId}/consultas/${c.id}`}>
                Consulta del {formatDateTime(c.createdAt, timeZone)}
              </a>
              <span>{c.aprobada ? 'Aprobada' : 'Pendiente de aprobar'}{c.esAutor ? '' : ' · de otra persona'}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
