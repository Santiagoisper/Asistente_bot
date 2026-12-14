'use client'

import { useCallback, useEffect, useState } from 'react'
import { ATTRIBUTE_ERROR_TEXTS, MIN_BIRTH_YEAR, MONTH_TEXTS, SEX_TEXTS, SEX_VALUES, formatBirthMonth, type AttributeErrorCode, type SubjectSex } from '../../lib/subjects/subject-attributes-ui'

interface Cargado {
  sex: SubjectSex | null
  birth: string | null
  arm: string | null
}

type Estado = { tipo: 'cargando' } | { tipo: 'oculto' } | { tipo: 'error' } | { tipo: 'ok'; cargado: Cargado; puedeCargar: boolean; ramas: string[] }

const CAMPO = 'mt-1 rounded border border-alphi-line px-2 py-1'

/**
 * Datos del participante que el filtro de procedimientos va a usar: sexo y mes/año de nacimiento, con desplegables
 * (sin texto libre). Lo que falta se muestra «Sin cargar», nunca como «no». Corregir agrega un registro nuevo:
 * lo anterior queda. Quien no puede ver participantes (403/404) o si la instalación todavía no tiene la tabla (503)
 * no ve el bloque.
 */
export function DatosDelParticipante({ studyId, subjectId }: { studyId: string; subjectId: string }) {
  const base = `/api/studies/${studyId}/subjects/${subjectId}/attributes`
  const [estado, setEstado] = useState<Estado>({ tipo: 'cargando' })
  const [sexo, setSexo] = useState('')
  const [mes, setMes] = useState('')
  const [anio, setAnio] = useState('')
  const [rama, setRama] = useState('')
  const [aviso, setAviso] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)
  const [editando, setEditando] = useState(false)

  const cargar = useCallback(async () => {
    try {
      const res = await fetch(base, { cache: 'no-store' })
      if (res.status === 403 || res.status === 404 || res.status === 503) return setEstado({ tipo: 'oculto' })
      if (!res.ok) return setEstado({ tipo: 'error' })
      const cuerpo = (await res.json()) as { attributes: Cargado | null; canEdit: boolean; armOptions?: string[] }
      const cargado = { sex: cuerpo.attributes?.sex ?? null, birth: cuerpo.attributes?.birth ?? null, arm: cuerpo.attributes?.arm ?? null }
      setSexo(cargado.sex ?? '')
      setAnio(cargado.birth?.slice(0, 4) ?? '')
      setMes(cargado.birth?.slice(5, 7) ?? '')
      setRama(cargado.arm ?? '')
      setEstado({ tipo: 'ok', cargado, puedeCargar: cuerpo.canEdit, ramas: cuerpo.armOptions ?? [] })
    } catch {
      setEstado({ tipo: 'error' })
    }
  }, [base])

  useEffect(() => {
    void cargar()
  }, [cargar])

  if (estado.tipo === 'oculto') return null

  const anioActual = new Date().getFullYear()
  const anios = Array.from({ length: anioActual - MIN_BIRTH_YEAR + 1 }, (_, i) => String(anioActual - i))
  const nacimiento = mes && anio ? `${anio}-${mes}` : null
  const mitad = (mes === '') !== (anio === '')

  async function guardar() {
    if (estado.tipo !== 'ok') return
    const cuerpo: { sex?: SubjectSex; birth?: string; arm?: string | null } = {}
    if (sexo && sexo !== estado.cargado.sex) cuerpo.sex = sexo as SubjectSex
    if (nacimiento && nacimiento !== estado.cargado.birth) cuerpo.birth = nacimiento
    // «» = sin rama: borra una rama mal cargada (el protocolo la definió y el paciente no pertenece).
    const ramaFinal = rama === '' ? null : rama
    if (ramaFinal !== estado.cargado.arm) cuerpo.arm = ramaFinal
    if (Object.keys(cuerpo).length === 0) return setAviso('No hay nada nuevo para guardar.')
    setGuardando(true)
    setAviso(null)
    try {
      const res = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) })
      if (res.status === 201) {
        setEditando(false)
        await cargar()
        return
      }
      const error = ((await res.json().catch(() => null)) as { error?: string } | null)?.error
      if (res.status === 429) setAviso('Demasiados intentos seguidos. Esperá un momento.')
      else if (res.status === 503) setAviso('Esta instalación todavía no puede guardar estos datos. No se guardó nada.')
      else setAviso(error && error in ATTRIBUTE_ERROR_TEXTS ? ATTRIBUTE_ERROR_TEXTS[error as AttributeErrorCode] : 'No se pudo guardar. Probá de nuevo.')
      if (error === 'no_change') await cargar()
    } catch {
      setAviso('No se pudo guardar. Probá de nuevo.')
    } finally {
      setGuardando(false)
    }
  }

  return (
    <section id="datos-del-participante" aria-labelledby="datos-titulo" className="mt-8 rounded-lg border border-alphi-line p-4">
      <h2 id="datos-titulo" className="text-base font-semibold">
        Datos del participante
      </h2>
      <p className="mt-1 text-sm text-alphi-inkmuted">Sexo, nacimiento y rama de procedimientos: sirven para saber qué procedimientos de cada visita le corresponden.</p>
      <details className="mt-1 text-sm text-alphi-inkmuted">
        <summary className="cursor-pointer text-alphi-accent">Cómo se corrige un dato</summary>
        <p className="mt-1">
          Se carga uno nuevo y el anterior queda guardado; nada se borra. Si falta un dato, Alphi no lo toma como «no»: lo marca «a revisar». La rama es
          solamente la de procedimientos del protocolo — nunca la asignación de tratamiento de un estudio ciego.
        </p>
      </details>
      {estado.tipo === 'cargando' && <p className="mt-3 text-sm">Cargando…</p>}
      {estado.tipo === 'error' && (
        <p role="alert" className="mt-3 text-sm text-alphi-danger">
          No se pudieron cargar los datos del participante.
        </p>
      )}
      {estado.tipo === 'ok' && !editando && (
        <>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-alphi-inkmuted">Sexo</dt>
            <dd>{estado.cargado.sex ? SEX_TEXTS[estado.cargado.sex] : <span className="text-alphi-inkmuted">Sin cargar</span>}</dd>
            <dt className="text-alphi-inkmuted">Nacimiento</dt>
            <dd>{estado.cargado.birth ? formatBirthMonth(estado.cargado.birth) : <span className="text-alphi-inkmuted">Sin cargar</span>}</dd>
            <dt className="text-alphi-inkmuted">Rama</dt>
            <dd>{estado.cargado.arm ?? <span className="text-alphi-inkmuted">Sin cargar</span>}</dd>
          </dl>
          {estado.puedeCargar ? (
            <button type="button" className="b-btn b-btn-s b-btn-secondary mt-3" onClick={() => setEditando(true)}>
              {estado.cargado.sex || estado.cargado.birth ? 'Corregir datos' : 'Cargar datos'}
            </button>
          ) : (
            <p className="mt-3 text-sm text-alphi-inkmuted">Los carga quien tiene delegadas las visitas de este estudio.</p>
          )}
        </>
      )}
      {estado.tipo === 'ok' && editando && (
        <div className="mt-3 flex flex-wrap items-end gap-4 text-sm">
          <label className="flex flex-col">
            Sexo
            <select value={sexo} onChange={(e) => setSexo(e.target.value)} className={CAMPO}>
              <option value="">Elegí una opción</option>
              {SEX_VALUES.map((valor) => (
                <option key={valor} value={valor}>
                  {SEX_TEXTS[valor]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col">
            Mes de nacimiento
            <select value={mes} onChange={(e) => setMes(e.target.value)} className={CAMPO}>
              <option value="">Mes</option>
              {MONTH_TEXTS.map((nombre, i) => (
                <option key={nombre} value={String(i + 1).padStart(2, '0')}>
                  {nombre}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col">
            Año de nacimiento
            <select value={anio} onChange={(e) => setAnio(e.target.value)} className={CAMPO}>
              <option value="">Año</option>
              {anios.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col">
            Rama de procedimientos
            <select value={rama} onChange={(e) => setRama(e.target.value)} className={CAMPO} disabled={estado.ramas.length === 0} title={estado.ramas.length === 0 ? 'El protocolo aprobado todavía no declara ramas de procedimientos' : undefined}>
              <option value="">Sin rama</option>
              {estado.ramas.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
          <span className="flex gap-2">
            <button type="button" className="b-btn b-btn-s b-btn-secondary" disabled={guardando || mitad} onClick={() => void guardar()}>
              {guardando ? 'Guardando…' : 'Guardar'}
            </button>
            <button
              type="button"
              className="b-btn b-btn-s b-btn-secondary"
              disabled={guardando}
              onClick={() => {
                setEditando(false)
                setAviso(null)
                void cargar()
              }}
            >
              Cancelar
            </button>
          </span>
          {mitad && <p className="basis-full text-alphi-inkmuted">Elegí el mes y el año, o ninguno.</p>}
        </div>
      )}
      {aviso && (
        <p role="alert" className="mt-2 text-sm text-alphi-danger">
          {aviso}
        </p>
      )}
    </section>
  )
}
