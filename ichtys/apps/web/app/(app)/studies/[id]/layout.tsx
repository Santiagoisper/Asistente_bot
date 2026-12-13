import Link from 'next/link'
import { validateStudyAccess, AccessError } from '@ichtys/auth'
import { StudyNav } from '../../../../components/ui/study-nav'

interface StudyLayoutProps {
  children: React.ReactNode
  params: Promise<{ id: string }>
}

export default async function StudyLayout({ children, params }: StudyLayoutProps) {
  const { id } = await params

  try {
    const { study } = await validateStudyAccess(id)

    return (
      <div className="mx-auto max-w-6xl">
        <div className="b-card rounded-b-none border-b-0 px-5 pt-4 pb-0 mb-0">
          <div className="mb-3 flex items-start justify-between gap-4">
            <div>
              <p className="text-b-label mb-1 text-alphi-ink">Estudio activo</p>
              <h1 className="text-[2rem] leading-[2.375rem] font-black text-alphi-ink">{study.name}</h1>
              {study.protocolNumber && (
                <p className="mt-0.5 font-mono text-sm text-alphi-inkmuted">{study.protocolNumber}</p>
              )}
            </div>
            <span className="mt-1 inline-flex shrink-0 items-center gap-1.5 rounded-full border border-alphi-accent/40 bg-alphi-accenttint px-2.5 py-0.5 text-xs font-semibold text-alphi-accent">
              <span className="h-1.5 w-1.5 rounded-full bg-alphi-accent" />
              Activo
            </span>
          </div>
          <StudyNav studyId={id} />
        </div>
        <div className="b-card min-h-[500px] rounded-t-none border-t-0 p-5">{children}</div>
      </div>
    )
  } catch (err) {
    if (err instanceof AccessError && err.status === 404) {
      // Respuesta uniforme: no se distingue «no existe» de «existe en otra
      // organización». Confirmar la existencia de un estudio a quien no puede
      // verlo es una fuga entre organizaciones.
      return (
        <div className="mx-auto max-w-lg py-16 text-center">
          <div className="b-card space-y-4 p-6">
            <p className="text-sm font-semibold text-alphi-ink">Estudio no disponible</p>
            <p className="text-sm text-alphi-inkmuted">
              No encontramos este estudio en la organización activa, o no tenés permiso para verlo. Si
              trabajás en más de un centro, revisá cuál está activo en el selector de arriba a la
              izquierda.
            </p>
            <Link href="/studies" className="b-btn b-btn-primary inline-block text-sm">
              Ir a mis estudios
            </Link>
          </div>
        </div>
      )
    }
    throw err
  }
}
