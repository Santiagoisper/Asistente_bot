import Link from 'next/link'
import { studyScopeFilter } from '@ichtys/auth/study-scope'
import { and, db, eq, studies } from '@ichtys/db'
import { getOsContext } from '../../../lib/os/context'
import { CreateStudyForm } from '../../../components/documents/create-study-form'

const STUDY_STATUS_LABEL: Record<string, string> = {
  active: 'Activo',
  closed: 'Cerrado',
  archived: 'Archivado',
}

export default async function StudiesPage() {
  // Organización, modo y alcance salen del mismo lugar que en el resto del OS.
  const ctx = await getOsContext()
  let studyList: { id: string; name: string; protocolNumber: string | null; status: string; createdAt: Date }[] = []

  if (ctx) {
    studyList = await db.query.studies.findMany({
      where: and(eq(studies.organizationId, ctx.orgId), studyScopeFilter(ctx.studyScope, studies.id)),
      orderBy: (s, ops) => [ops.desc(s.createdAt)],
    })
  }

  const activeCount = studyList.filter((s) => s.status === 'active').length

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Los 3 botones de la derecha no entraban en 375px junto al título
          (fila fija empujaba la página a 392px). flex-col en mobile baja los
          botones debajo del título, y flex-wrap los deja envolver entre sí
          si hace falta en vez de forzar el ancho de la página. */}
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-b-label mb-1 text-alphi-inkmuted">Mis estudios</p>
          <h1 className="text-b-h1 text-alphi-ink">Estudios clínicos</h1>
          <p className="mt-1 text-b-help text-alphi-inkmuted">
            {activeCount} activo{activeCount !== 1 ? 's' : ''} &middot; {studyList.length} en total
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/library" className="b-btn b-btn-secondary b-btn-m text-sm">
            Librería
          </Link>
          <Link href="/studies/import" className="b-btn b-btn-secondary b-btn-m text-sm">
            Importar varios
          </Link>
          <CreateStudyForm />
        </div>
      </div>

      {studyList.length === 0 ? (
        <div className="b-card flex flex-col items-center justify-center gap-4 py-16 text-center">
          <div>
            <p className="text-base font-bold text-alphi-ink">Sin estudios todavía</p>
            <p className="mt-1 max-w-xs text-sm text-alphi-inkmuted">
              Creá tu primer estudio, subí el protocolo y empezá a consultar.
            </p>
          </div>
          <CreateStudyForm />
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {studyList.map((study) => (
            <Link
              key={study.id}
              href={`/studies/${study.id}/chat`}
              className="b-card group flex min-w-0 flex-col gap-3 p-5 transition-all duration-150 hover:border-alphi-accent/40 hover:shadow-b-lift"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base font-bold text-alphi-ink transition-colors group-hover:text-alphi-accent">
                    {study.name}
                  </p>
                  {study.protocolNumber && (
                    <p className="mt-0.5 font-mono text-xs text-alphi-inkmuted">{study.protocolNumber}</p>
                  )}
                </div>
                <span className={[
                  'inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold',
                  study.status === 'active'
                    ? 'border-alphi-accent/40 bg-alphi-accenttint text-alphi-accent'
                    : 'border-alphi-line bg-alphi-band text-alphi-inkmuted',
                ].join(' ')}>
                  {STUDY_STATUS_LABEL[study.status] ?? study.status}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <p className="text-xs text-alphi-inkmuted">
                  {new Date(study.createdAt).toLocaleDateString('es', { day: '2-digit', month: 'short', year: 'numeric' })}
                </p>
                <span className="text-xs font-semibold text-alphi-accent opacity-0 transition-opacity group-hover:opacity-100">
                  Consultar &rarr;
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
