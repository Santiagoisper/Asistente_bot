'use client'

import type { Aviso, Frase } from '@ichtys/clinical'
// Subruta sin `node:crypto`: el navegador no debe cargar el módulo de hashes.
import { AVISOS_QUE_EXIGEN_CONFIRMACION, bloqueos, problemasDeAprobacion } from '@ichtys/clinical/consulta/bloqueos'
import { useMemo, useState } from 'react'
import { AVISO_TEXTO, ErrorDeConsulta, marca, ROL_TEXTO, textoBloqueo, textoProblema, type VistaConsulta, type VistaTramo } from '../../lib/consulta/vista'

const focusRing =
  'focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus'

interface Props {
  vista: VistaConsulta
  /** Guarda las frases como una revisión nueva. Lo decide quien monta la pantalla (todavía no hay dónde guardar). */
  onGuardar: (frases: Frase[]) => Promise<void> | void
  /** Aprueba la revisión guardada, dejando constancia de los avisos confirmados. */
  onAprobar: (confirmados: Aviso[]) => Promise<void> | void
  /** Aviso de arriba. Con datos simulados (la demo) es el texto de prototipo; conectado a las rutas, quien monta lo cambia. */
  aviso?: string
}

const ROL_CLASE: Record<VistaTramo['rol'], string> = {
  medico: 'bg-alphi-accenttint text-alphi-accent',
  paciente: 'bg-alphi-band text-alphi-inkmuted',
  incierto: 'bg-alphi-warningsoft text-alphi-warning',
}

export function RevisionConsulta({ vista, onGuardar, onAprobar, aviso = 'Prototipo con datos simulados. Esta pantalla todavía no guarda nada en el sistema.' }: Props) {
  const [guardadas, setGuardadas] = useState<Frase[]>(vista.frases)
  const [borrador, setBorrador] = useState<Record<string, string>>({})
  const [confirmados, setConfirmados] = useState<Aviso[]>([])
  const [seleccionada, setSeleccionada] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [aprobada, setAprobada] = useState(false)

  const porId = useMemo(() => new Map(vista.tramos.map((t) => [t.id, t])), [vista.tramos])
  const textoDe = (f: Frase) => borrador[f.id] ?? f.texto
  const hayCambios = guardadas.some((f) => textoDe(f) !== f.texto)

  // Los problemas salen SIEMPRE de las frases guardadas, nunca de los de la primera revisión.
  const problemas = useMemo(() => problemasDeAprobacion({ frases: guardadas }, vista.tramos), [guardadas, vista.tramos])
  const pendientes = bloqueos({ problemas, avisos: vista.avisos, confirmados })
  const motivos = [...pendientes.map(textoBloqueo), ...(hayCambios ? ['Hay cambios sin guardar: guárdelos antes de aprobar.'] : [])]
  const puedeAprobar = motivos.length === 0 && !ocupado && !aprobada

  const citadas = useMemo(() => {
    const f = guardadas.find((x) => x.id === seleccionada)
    return new Set(f?.tramos ?? [])
  }, [guardadas, seleccionada])

  async function guardar() {
    setOcupado(true)
    setError(null)
    try {
      const nuevas = guardadas.map((f) => ({ ...f, texto: textoDe(f) }))
      await onGuardar(nuevas)
      setGuardadas(nuevas)
      setBorrador({})
    } catch (e) {
      setError(e instanceof ErrorDeConsulta ? e.message : 'No se pudo guardar. Los cambios siguen en pantalla; vuelva a intentarlo.')
    } finally {
      setOcupado(false)
    }
  }

  async function aprobar() {
    setOcupado(true)
    setError(null)
    try {
      await onAprobar(confirmados)
      setAprobada(true)
    } catch (e) {
      setError(e instanceof ErrorDeConsulta ? e.message : 'No se pudo aprobar la nota.')
    } finally {
      setOcupado(false)
    }
  }

  function alternar(aviso: Aviso) {
    setConfirmados((c) => (c.includes(aviso) ? c.filter((a) => a !== aviso) : [...c, aviso]))
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="rounded-lg border border-alphi-line bg-alphi-band px-3 py-2 text-sm text-alphi-inkmuted">
        {aviso}
      </p>

      {vista.avisos.length > 0 && (
        <section aria-label="Avisos" className="flex flex-col gap-2">
          {vista.avisos.map((aviso) => (
            <div key={aviso} role="alert" className="rounded-lg border border-alphi-warning/40 bg-alphi-warningsoft px-3 py-2 text-sm text-alphi-warning">
              <p className="font-semibold">{AVISO_TEXTO[aviso].titulo}</p>
              <p>{AVISO_TEXTO[aviso].detalle}</p>
              {AVISOS_QUE_EXIGEN_CONFIRMACION.includes(aviso) && (
                <label className="mt-2 flex min-h-11 items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    className="size-5"
                    checked={confirmados.includes(aviso)}
                    onChange={() => alternar(aviso)}
                    disabled={aprobada}
                  />
                  Lo leí y lo acepto
                </label>
              )}
            </div>
          ))}
        </section>
      )}

      <p className="text-sm text-alphi-inkmuted">
        Voces detectadas: {vista.resumen.medico} del médico, {vista.resumen.paciente} del paciente, {vista.resumen.incierto} sin confirmar.
      </p>

      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-label="Borrador de la nota" className="flex flex-col gap-3">
          <h2 className="text-lg font-bold text-alphi-ink">Borrador de la nota</h2>
          {guardadas.length === 0 && <p className="text-sm text-alphi-inkmuted">La nota no tiene ninguna frase.</p>}
          {guardadas.map((f) => {
            const suyos = problemas.filter((p) => p.fraseId === f.id)
            const activa = seleccionada === f.id
            return (
              <div
                key={f.id}
                data-frase={f.id}
                className={`b-card flex flex-col gap-2 p-3 ${activa ? 'ring-2 ring-alphi-accent/50' : ''}`}
              >
                <textarea
                  aria-label={`Texto de la frase ${f.id}`}
                  className={`min-h-20 w-full rounded-lg border border-alphi-line bg-alphi-surface px-2.5 py-2 text-sm text-alphi-ink ${focusRing}`}
                  value={textoDe(f)}
                  onChange={(e) => setBorrador((b) => ({ ...b, [f.id]: e.target.value }))}
                  onFocus={() => setSeleccionada(f.id)}
                  disabled={aprobada}
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-alphi-inkmuted">Se apoya en:</span>
                  {f.tramos.length === 0 && <span className="text-xs font-semibold text-alphi-danger">ningún audio</span>}
                  {f.tramos.map((id) => {
                    const t = porId.get(id)
                    return t ? (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setSeleccionada(f.id)}
                        className={`min-h-11 rounded-full px-3 text-xs font-semibold ${ROL_CLASE[t.rol]} ${focusRing}`}
                      >
                        {marca(t.inicioMs)} · {ROL_TEXTO[t.rol]}
                      </button>
                    ) : (
                      <span key={id} className="rounded-full bg-alphi-dangersoft px-3 py-1 text-xs font-semibold text-alphi-danger">
                        tramo que no existe
                      </span>
                    )
                  })}
                </div>
                {suyos.length > 0 && (
                  <ul className="list-disc pl-5 text-xs font-medium text-alphi-danger">
                    {[...new Set(suyos.map(textoProblema))].map((m) => (
                      <li key={m}>{m}</li>
                    ))}
                  </ul>
                )}
              </div>
            )
          })}
          <p className="text-xs text-alphi-inkmuted">
            Antes de aprobar, lea cada frase contra el texto del audio que cita. El sistema comprueba que la cita exista y que se
            sepa quién habló, pero no puede comprobar que la frase diga lo mismo que el audio.
          </p>
        </section>

        <section aria-label="Lo que se dijo" className="flex flex-col gap-2">
          <h2 className="text-lg font-bold text-alphi-ink">Lo que se dijo</h2>
          <ol className="flex flex-col gap-1.5">
            {vista.tramos.map((t) => (
              <li
                key={t.id}
                data-tramo={t.id}
                data-citado={citadas.has(t.id) ? 'si' : 'no'}
                className={`rounded-lg border px-3 py-2 text-sm ${citadas.has(t.id) ? 'border-alphi-accent/40 bg-alphi-accenttint' : 'border-alphi-line bg-alphi-surface'}`}
              >
                <span className={`mr-2 inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${ROL_CLASE[t.rol]}`}>
                  {marca(t.inicioMs)} · {ROL_TEXTO[t.rol]}
                </span>
                {t.texto}
              </li>
            ))}
          </ol>
        </section>
      </div>

      {motivos.length > 0 && !aprobada && (
        <section aria-label="Qué impide aprobar" className="rounded-lg border border-alphi-line bg-alphi-surface px-3 py-2 text-sm">
          <p className="font-semibold text-alphi-ink">Todavía no se puede aprobar:</p>
          <ul className="list-disc pl-5 text-alphi-inkmuted">
            {[...new Set(motivos)].map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </section>
      )}

      {error && (
        <p role="alert" className="text-sm font-medium text-alphi-danger">
          {error}
        </p>
      )}
      {aprobada && <p className="text-sm font-semibold text-alphi-success">Nota aprobada.</p>}

      <div className="flex flex-wrap gap-2">
        <button type="button" className="b-btn b-btn-s b-btn-secondary min-h-11" onClick={guardar} disabled={!hayCambios || ocupado || aprobada}>
          Guardar cambios
        </button>
        <button type="button" className="b-btn b-btn-s b-btn-primary min-h-11" onClick={aprobar} disabled={!puedeAprobar}>
          Aprobar nota
        </button>
      </div>
    </div>
  )
}
