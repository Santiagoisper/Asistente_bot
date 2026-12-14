import { notFound } from 'next/navigation'
import { getLatestStudySpec, studySpecSchema } from '@ichtys/ingestion'
import { Card, EmptyState, LoadError, PageHeader, Pill } from '../../../components/os/ui'
import { isOsEnabled } from '../../../lib/flags'
import { getOsContext } from '../../../lib/os/context'
import { listStudiesWithReadyDocs, type StudyOption } from '../../../lib/os/inicio-data'
import { buildVisitSheet, sourcePagesLabel, type VisitSheetRow } from '../../../lib/visitas/visit-sheet'

export const dynamic = 'force-dynamic'

const SUBTITLE = 'El cronograma de visitas de cada protocolo, con sus procedimientos y la página de donde salió cada uno.'

/**
 * Visitas, fase 1: cronograma del protocolo en solo lectura. El estudio se elige por ?estudio=, y solo se
 * acepta uno de los que la persona puede ver (el mismo listado que filtra por alcance). No guarda nada.
 */
export default async function VisitasPage({ searchParams }: { searchParams?: Promise<{ estudio?: string }> }) {
  if (!isOsEnabled()) notFound()
  const ctx = await getOsContext()
  if (!ctx) {
    return (
      <div className="mx-auto flex max-w-4xl flex-col gap-5">
        <PageHeader title="Visitas" subtitle={SUBTITLE} />
        <EmptyState title="Elegí una organización" detail="Para ver las visitas necesitás tener una organización activa." />
      </div>
    )
  }

  let studies: StudyOption[] | null = null
  try {
    studies = await listStudiesWithReadyDocs(ctx.orgId, ctx.studyScope)
  } catch {
    studies = null
  }
  if (studies === null) {
    return (
      <div className="mx-auto flex max-w-4xl flex-col gap-5">
        <PageHeader title="Visitas" subtitle={SUBTITLE} />
        <LoadError what="los protocolos" />
      </div>
    )
  }
  if (studies.length === 0) {
    return (
      <div className="mx-auto flex max-w-4xl flex-col gap-5">
        <PageHeader title="Visitas" subtitle={SUBTITLE} />
        <EmptyState title="Todavía no hay protocolos listos" detail="Cuando subas un protocolo y termine de procesarse, su cronograma de visitas aparece acá." />
      </div>
    )
  }

  const requested = (searchParams ? await searchParams : undefined)?.estudio
  const study = studies.find((s) => s.id === requested) ?? studies[0]!

  let rows: VisitSheetRow[] | null = null
  let approved = false
  try {
    const approvedRow = await getLatestStudySpec({ orgId: ctx.orgId, studyId: study.id, approvedOnly: true })
    const row = approvedRow ?? (await getLatestStudySpec({ orgId: ctx.orgId, studyId: study.id }))
    approved = approvedRow !== null
    const parsed = row ? studySpecSchema.safeParse(row.spec) : null
    rows = parsed?.success ? buildVisitSheet(parsed.data) : []
  } catch {
    rows = null
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <PageHeader title="Visitas" subtitle={SUBTITLE} />

      <nav aria-label="Protocolos" className="flex flex-wrap gap-2">
        {studies.map((s) => (
          <a
            key={s.id}
            href={`/visitas?estudio=${s.id}`}
            aria-current={s.id === study.id ? 'page' : undefined}
            className={`b-btn b-btn-s ${s.id === study.id ? 'b-btn-primary' : 'b-btn-secondary'}`}
          >
            {s.label}
          </a>
        ))}
      </nav>

      <p role="note" className="rounded-xl border border-alphi-warning/40 bg-alphi-warningsoft px-4 py-3 text-sm text-alphi-warning">
        Esta lista muestra todos los procedimientos de cada visita. Todavía no distingue por rama del estudio ni por
        condiciones del paciente: antes de usarla con un paciente, confirmá con el protocolo cuáles le corresponden.
      </p>
      {rows !== null && rows.length > 0 && !approved ? (
        <p role="note" className="rounded-xl border border-alphi-line bg-alphi-band px-4 py-3 text-sm text-alphi-inkmuted">
          Este protocolo todavía no está aprobado: el cronograma puede cambiar. Se aprueba en Protocolos.
        </p>
      ) : null}

      {rows === null ? (
        <LoadError what="el cronograma" />
      ) : rows.length === 0 ? (
        <EmptyState title="Este protocolo todavía no tiene cronograma" detail="Cuando se extraigan las visitas del protocolo, aparecen acá." />
      ) : (
        <ol className="flex flex-col gap-3">
          {rows.map((row) => (
            <li key={row.order}>
              <Card
                labelledBy={`visita-${row.order}`}
                title={row.name}
                subtitle={[row.label, row.day !== null ? `día ${row.day}` : null, row.window !== '—' ? `ventana ${row.window}` : 'sin ventana en el protocolo'].filter(Boolean).join(' · ')}
                action={row.needsReview ? <Pill tone="warn">Revisar</Pill> : undefined}
              >
                {row.procedures.length === 0 ? (
                  <p className="text-sm text-alphi-inkmuted">El protocolo no lista procedimientos para esta visita.</p>
                ) : (
                  <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-alphi-ink">
                    {row.procedures.map((p, i) => (
                      <li key={`${i}-${p}`}>{p}</li>
                    ))}
                  </ul>
                )}
                {row.sourcePages.length > 0 ? <p className="mt-3 text-b-help text-alphi-inkmuted">Fuente: {sourcePagesLabel(row.sourcePages)} del protocolo</p> : null}
              </Card>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
