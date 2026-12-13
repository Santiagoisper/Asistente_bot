'use client'

import type { Aviso, Frase } from '@ichtys/clinical'
import { useEffect, useRef, useState } from 'react'
import { ErrorDeConsulta, type VistaConsulta } from '../../lib/consulta/vista'
import { RevisionConsulta } from './revision-consulta'

/**
 * La pantalla de revisión conectada a las rutas de verdad (PROTOTIPO). Lee la consulta guardada,
 * guarda cada edición como revisión nueva y aprueba. No decide nada: el servidor valida quién
 * puede, qué revisión es la vigente y qué bloquea la aprobación; acá solo se traducen sus
 * respuestas a mensajes que la persona entienda.
 */
interface Lectura {
  vista: VistaConsulta
  baseHash: string
  numero: number
  aprobada: boolean
  esAutor: boolean
}

const MENSAJE_GUARDAR: Record<number, string> = {
  409: 'Alguien guardó una versión más nueva de esta nota. Recargue la página para verla; sus cambios siguen en pantalla hasta entonces.',
  403: 'No tiene permiso para guardar esta nota.',
  404: 'Esta consulta ya no existe.',
}

const MENSAJE_APROBAR: Record<number, string> = {
  403: 'Solo puede aprobar la nota quien hizo la consulta.',
  409: 'La nota cambió o ya fue aprobada. Recargue la página para ver la versión vigente.',
  422: 'La nota todavía tiene puntos sin resolver. Revise los avisos y vuelva a intentar.',
  404: 'Esta consulta ya no existe.',
}

export function ConsultaConectada({ studyId, subjectId, consultaId }: { studyId: string; subjectId: string; consultaId: string }) {
  const base = `/api/studies/${encodeURIComponent(studyId)}/subjects/${encodeURIComponent(subjectId)}/consultas/${encodeURIComponent(consultaId)}`
  const [lectura, setLectura] = useState<Lectura | null>(null)
  const [fallo, setFallo] = useState<string | null>(null)
  // El hash vigente se actualiza al guardar, sin volver a montar la pantalla (se perderían los textos en edición).
  const hashVigente = useRef('')

  useEffect(() => {
    let vivo = true
    fetch(base, { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status))
        const data = (await res.json()) as Lectura
        if (!vivo) return
        hashVigente.current = data.baseHash
        setLectura(data)
      })
      .catch((e: Error) => vivo && setFallo(e.message === '404' ? 'No se encontró la consulta.' : 'No se pudo abrir la consulta.'))
    return () => {
      vivo = false
    }
  }, [base])

  if (fallo) return <p role="alert" className="text-sm text-alphi-danger">{fallo}</p>
  if (!lectura) return <p className="text-sm text-alphi-inkmuted">Abriendo la consulta…</p>

  async function onGuardar(frases: Frase[]) {
    const res = await fetch(`${base}/revisiones`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseHash: hashVigente.current, frases }),
    })
    if (!res.ok) throw new ErrorDeConsulta(MENSAJE_GUARDAR[res.status] ?? 'No se pudo guardar. Los cambios siguen en pantalla; vuelva a intentarlo.')
    hashVigente.current = ((await res.json()) as { hash: string }).hash
  }

  async function onAprobar(confirmados: Aviso[]) {
    const res = await fetch(`${base}/aprobacion`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revisionHash: hashVigente.current, confirmados }),
    })
    if (!res.ok) throw new ErrorDeConsulta(MENSAJE_APROBAR[res.status] ?? 'No se pudo aprobar la nota.')
  }

  return (
    <div className="flex flex-col gap-3">
      {lectura.aprobada && <p role="status" className="rounded-lg border border-alphi-line bg-alphi-band px-3 py-2 text-sm">Esta nota ya fue aprobada. No se puede editar.</p>}
      {!lectura.aprobada && !lectura.esAutor && (
        <p role="status" className="rounded-lg border border-alphi-warning/40 bg-alphi-warningsoft px-3 py-2 text-sm text-alphi-warning">
          Puede revisar y editar la nota, pero solo quien hizo la consulta puede aprobarla.
        </p>
      )}
      <RevisionConsulta
        vista={lectura.vista}
        onGuardar={onGuardar}
        onAprobar={onAprobar}
        aviso="Esto deja constancia de quién aprobó la nota y cuándo; todavía no tiene el valor de una aprobación electrónica formal. Prototipo: la nota no pasa sola a la historia clínica."
      />
    </div>
  )
}
