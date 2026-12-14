import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Suspense, type ReactNode } from 'react'
import { BookOpen, CalendarDays, FlaskConical, MessageSquare, Mic } from 'lucide-react'
import { ModuleCard } from '../../../components/os/module-card'
import { UnassignedAudiosPanel } from '../../../components/dictation/unassigned-audios-panel'
import { ProtocolIntelligence } from '../../../components/os/protocol-intelligence'
import { ButtonLink, Card, EmptyState, LoadError, Pill, StatCard, cardClass } from '../../../components/os/ui'
import { KIND_LABELS, STATUS_LABELS } from '../../../lib/agenda/agenda-schema'
import { listAgendaDay } from '../../../lib/agenda/agenda-service'
import { dayKeyInZone } from '../../../lib/agenda/agenda-time'
import { daySummary, toAgendaCard } from '../../../lib/agenda/agenda-view'
import { isOsEnabled } from '../../../lib/flags'
import { getFirstName, getOsContext, type OsContext } from '../../../lib/os/context'
import { greetingFor, longDate, sinceLabel } from '../../../lib/os/greeting'
import {
  countActiveStudies,
  countPendingLabWork,
  labOutcomes30d,
  listPriorityItems,
  listStudiesWithReadyDocs,
} from '../../../lib/os/inicio-data'
import { formatCounter, statusCopy } from '../../../lib/os/module-status'
import { isExternalHref } from '../../../lib/os/priority'
import { loadOrgTimeZone } from '../../../lib/os/org-settings'
import { loadModuleSummary } from '../../../lib/os/summaries'
import { lastRetentionRun, retentionRunItem } from '../../../lib/os/retention-watch'

export const dynamic = 'force-dynamic'

const PRIORITY_VISIBLE = 8
const number = new Intl.NumberFormat('es-AR')

function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-[14px] bg-alphi-surface shadow-b-card ${className ?? 'h-28'}`} />
}

/** Cada widget carga por separado: si uno falla, muestra su error y el resto sigue. */
async function guarded(what: string, render: () => Promise<ReactNode>): Promise<ReactNode> {
  try {
    return await render()
  } catch {
    console.error(`[os/inicio] widget failed: ${what}`)
    return (
      <div className={cardClass}>
        <LoadError what={what} />
      </div>
    )
  }
}

async function Greeting() {
  const now = new Date()
  const firstName = await getFirstName()
  return (
    <div className="rounded-[14px] bg-alphi-accenttint px-6 py-5">
      <p className="text-sm font-medium capitalize text-alphi-accent">{longDate(now)}</p>
      <h1 className="mt-1 text-b-h1 text-alphi-ink">
        {greetingFor(now)}
        {firstName ? `, ${firstName}` : ''}
      </h1>
      <p className="mt-1 text-b-body text-alphi-inkmuted">Este es el estado de las operaciones de investigación clínica de hoy.</p>
    </div>
  )
}

async function TodayTurnsStat({ ctx }: { ctx: OsContext }) {
  return guarded('los turnos de hoy', async () => {
    const timeZone = await loadOrgTimeZone(ctx.orgId)
    const live = (await listAgendaDay({ orgId: ctx.orgId, scope: ctx.studyScope, dayKey: dayKeyInZone(new Date(), timeZone), timeZone, includeSubjects: false })).filter((entry) => entry.status !== 'cancelled')
    const pending = live.filter((entry) => entry.status === 'scheduled').length
    return (
      <StatCard
        label="Turnos de hoy"
        value={number.format(live.length)}
        note={live.length === 0 ? 'sin turnos' : pending === 0 ? 'todos resueltos' : `${pending} ${pending === 1 ? 'pendiente' : 'pendientes'}`}
        icon={<CalendarDays aria-hidden="true" className="h-6 w-6" strokeWidth={1.75} />}
        href="/agenda"
      />
    )
  })
}

async function ActiveStudiesStat({ ctx }: { ctx: OsContext }) {
  return guarded('los protocolos activos', async () => {
    const total = await countActiveStudies(ctx.orgId, ctx.studyScope)
    return (
      <StatCard
        label="Protocolos activos"
        value={number.format(total)}
        note={total === 1 ? 'estudio' : 'estudios'}
        icon={<BookOpen aria-hidden="true" className="h-6 w-6" strokeWidth={1.75} />}
        href="/studies"
      />
    )
  })
}

async function PendingLabsStat({ ctx }: { ctx: OsContext }) {
  return guarded('los laboratorios pendientes', async () => {
    const icon = <FlaskConical aria-hidden="true" className="h-6 w-6" strokeWidth={1.75} />
    if (!ctx.canSeeSubjects) {
      return <StatCard label="Labs pendientes" value={null} note="Tu rol no ve datos de sujetos" icon={icon} />
    }
    const total = await countPendingLabWork(ctx.orgId, ctx.studyScope)
    return (
      <StatCard
        label="Labs pendientes"
        value={number.format(total)}
        note={total === 0 ? 'nada por revisar' : 'por confirmar'}
        icon={icon}
        href="/laboratorios"
      />
    )
  })
}

async function OpenQueriesStat({ ctx }: { ctx: OsContext }) {
  return guarded('las queries abiertas', async () => {
    const result = await loadModuleSummary('queries', ctx.userId, ctx.orgId)
    const counter = result.summary?.counters.find((entry) => entry.key === 'open_queries')
    return (
      <StatCard
        label="Queries abiertas"
        value={counter ? formatCounter(counter) : null}
        note={counter ? 'en el sistema de queries' : result.status === 'ok' ? 'sin dato' : statusCopy(result.status).label}
        icon={<MessageSquare aria-hidden="true" className="h-6 w-6" strokeWidth={1.75} />}
        href="/queries"
      />
    )
  })
}

/** Turnos de hoy en la hora del sitio. Los cancelados no se listan. */
async function TodayAgenda({ ctx }: { ctx: OsContext }) {
  return guarded('la jornada de hoy', async () => {
    const timeZone = await loadOrgTimeZone(ctx.orgId)
    const today = dayKeyInZone(new Date(), timeZone)
    const cards = (await listAgendaDay({ orgId: ctx.orgId, scope: ctx.studyScope, dayKey: today, timeZone, includeSubjects: ctx.canSeeSubjects }))
      .map((entry) => toAgendaCard(entry, timeZone))
      .filter((card) => card.status !== 'cancelled')
    if (cards.length === 0) {
      return <EmptyState title="No hay turnos para hoy" detail="Cuando agendes una visita para hoy, aparece acá con su hora, sujeto, estudio y estado." action={<ButtonLink href="/agenda" variant="solid">Agendar un turno</ButtonLink>} />
    }
    return (
      <>
        <p className="mb-2 text-b-help text-alphi-inkmuted">{daySummary(cards)}</p>
        <ol className="flex flex-col">
          {cards.slice(0, 8).map((card) => (
            <li key={card.id}>
              <Link href="/agenda" className="flex min-h-11 items-center justify-between gap-3 rounded-xl px-3 py-2 hover:bg-alphi-band focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-alphi-focus">
                <span className="flex min-w-0 items-center gap-3">
                  <span className="w-12 shrink-0 text-b-data tabular-nums text-alphi-ink">{card.time}</span>
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] font-semibold text-alphi-ink">{card.title}</span>
                    <span className="block truncate text-sm text-alphi-inkmuted">{[card.subjectCode, card.studyLabel, KIND_LABELS[card.kind]].filter(Boolean).join(' · ')}</span>
                  </span>
                </span>
                <Pill tone={card.status === 'done' ? 'ok' : card.status === 'no_show' ? 'error' : 'info'}>{STATUS_LABELS[card.status]}</Pill>
              </Link>
            </li>
          ))}
        </ol>
        {cards.length > 8 ? <p className="mt-2 text-sm text-alphi-inkmuted">Y {cards.length - 8} más en la agenda.</p> : null}
      </>
    )
  })
}

/**
 * Consulta asistida (PROTOTIPO). Con turnos pendientes hoy, lleva a la ficha del próximo sujeto, donde está
 * la consulta de prueba. No crea nada: la consulta simulada se crea a mano en la ficha. El sujeto solo llega
 * acá si quien mira puede ver sujetos (listAgenda devuelve subjectId null si no).
 * Todavía no hay médico asignado por turno: se muestra el próximo turno del sitio, sea de quien sea.
 */
async function ConsultaAsistidaCard({ ctx }: { ctx: OsContext }) {
  let next: { studyId: string; subjectId: string; subjectCode: string | null; studyLabel: string; time: string } | null = null
  try {
    const timeZone = await loadOrgTimeZone(ctx.orgId)
    const now = Date.now()
    const entries = await listAgendaDay({ orgId: ctx.orgId, scope: ctx.studyScope, dayKey: dayKeyInZone(new Date(), timeZone), timeZone, includeSubjects: ctx.canSeeSubjects })
    const pending = entries
      .filter((e) => e.subjectId !== null && e.status === 'scheduled' && e.startsAt.getTime() + e.durationMinutes * 60_000 >= now)
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0]
    if (pending && pending.subjectId) {
      next = { studyId: pending.studyId, subjectId: pending.subjectId, subjectCode: pending.subjectCode, studyLabel: pending.studyLabel, time: toAgendaCard(pending, timeZone).time }
    }
  } catch {
    next = null
  }
  return (
    <Card
      labelledBy="consulta-asistida"
      title="Consulta asistida"
      subtitle="Escucha la consulta, la transcribe y propone un borrador de evolución."
      action={<Pill tone="soon">Prototipo</Pill>}
    >
      <div className="flex items-start gap-4 rounded-xl border border-dashed border-alphi-line bg-alphi-band px-4 py-5">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-alphi-surface text-alphi-accent">
          <Mic aria-hidden="true" className="h-6 w-6" strokeWidth={1.75} />
        </span>
        <div className="min-w-0">
          <p className="text-b-body text-alphi-inkmuted">
            Es una consulta de prueba con una conversación inventada: no hay audio de nadie. Sirve para probar cómo se
            revisa y se aprueba la nota. No se graba a ningún paciente hasta tener el consentimiento y el acuerdo de datos
            del proveedor de transcripción.
          </p>
          {next ? (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <span className="text-sm text-alphi-ink">
                Próximo turno: <span className="tabular-nums">{next.time}</span>
                {[next.subjectCode, next.studyLabel].filter(Boolean).length > 0 ? ` · ${[next.subjectCode, next.studyLabel].filter(Boolean).join(' · ')}` : ''}
              </span>
              <ButtonLink href={`/studies/${next.studyId}/subjects/${next.subjectId}`}>Abrir ficha y consulta de prueba</ButtonLink>
            </div>
          ) : (
            <p className="mt-3 text-sm text-alphi-inkmuted">Cuando haya un turno pendiente hoy, aparece acá el acceso a su ficha.</p>
          )}
        </div>
      </div>
    </Card>
  )
}

async function PriorityList({ ctx }: { ctx: OsContext }) {
  return guarded('la atención prioritaria', async () => {
    const now = new Date()
    const satellites = await Promise.all(
      (['queries', 'viaticos', 'operacion'] as const).map(async (module) => ({
        module,
        alerts: (await loadModuleSummary(module, ctx.userId, ctx.orgId)).summary?.alerts ?? [],
      })),
    )
    // Solo para quien administra el centro: si la tarea diaria de borrado de grabaciones no corre.
    const retention = ctx.canAdministerOrg ? retentionRunItem(await lastRetentionRun(), now) : null
    const items = await listPriorityItems(ctx.orgId, ctx.studyScope, {
      includeSubjects: ctx.canSeeSubjects,
      satellites,
      system: retention ? [retention] : [],
    })
    const visible = items.slice(0, PRIORITY_VISIBLE)
    const rest = items.slice(PRIORITY_VISIBLE)

    const row = (item: (typeof items)[number]) => {
      const body = (
        <>
          <span className="min-w-0">
            <span className="block text-[15px] font-semibold text-alphi-ink">{item.title}</span>
            {/* Un aviso del sistema se lee entero: cortado no dice qué pasa. */}
            <span className={`block text-sm text-alphi-inkmuted ${item.kind === 'system' ? '' : 'truncate'}`}>{item.detail}</span>
          </span>
          <span className="flex shrink-0 items-center gap-2">
            {item.since ? <span className="text-xs text-alphi-inkmuted">{sinceLabel(new Date(item.since), now)}</span> : null}
            <Pill tone={item.severity === 'high' ? 'error' : item.severity === 'medium' ? 'warn' : 'idle'}>
              {item.severity === 'high' ? 'Alta' : item.severity === 'medium' ? 'Media' : 'Baja'}
            </Pill>
          </span>
        </>
      )
      const className =
        'flex min-h-11 items-center justify-between gap-3 rounded-xl px-3 py-2 hover:bg-alphi-band focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-alphi-focus'
      return (
        <li key={item.id}>
          {item.href === null ? (
            <div className="flex min-h-11 items-center justify-between gap-3 rounded-xl px-3 py-2">{body}</div>
          ) : isExternalHref(item.href) ? (
            <a href={item.href} target="_blank" rel="noopener noreferrer" className={className}>
              {body}
            </a>
          ) : (
            <Link href={item.href} className={className}>
              {body}
            </Link>
          )}
        </li>
      )
    }

    return (
      <Card labelledBy="atencion-prioritaria" title="Atención prioritaria" subtitle="Lo que hoy necesita que alguien actúe.">
        {items.length === 0 ? (
          <EmptyState title="Nada pendiente" detail="No hay laboratorios por confirmar, documentos con error ni specs sin aprobar." />
        ) : (
          <>
            <ul className="flex flex-col gap-1">{visible.map(row)}</ul>
            {rest.length > 0 ? (
              <details className="mt-2">
                <summary className="inline-flex min-h-11 cursor-pointer items-center px-3 text-sm font-bold text-alphi-accent">
                  Ver todos ({items.length})
                </summary>
                <ul className="flex flex-col gap-1">{rest.map(row)}</ul>
              </details>
            ) : null}
          </>
        )}
      </Card>
    )
  })
}

async function ProtocolIntelligenceCard({ ctx }: { ctx: OsContext }) {
  return guarded('Protocol Intelligence', async () => {
    const studies = await listStudiesWithReadyDocs(ctx.orgId, ctx.studyScope)
    return (
      <Card
        labelledBy="protocol-intelligence"
        title="Protocol Intelligence"
        subtitle="Preguntale al protocolo y recibí la respuesta con sus referencias."
        action={<ButtonLink href="/studies">Ver protocolos</ButtonLink>}
      >
        {studies.length === 0 ? (
          <EmptyState
            title="Todavía no hay protocolos listos"
            detail="Cargá el protocolo de un estudio y esperá a que termine de procesarse para poder consultarlo."
            action={<ButtonLink href="/studies" variant="solid">Ir a Protocolos</ButtonLink>}
          />
        ) : (
          <ProtocolIntelligence studies={studies} />
        )}
      </Card>
    )
  })
}

async function LabsCard({ ctx }: { ctx: OsContext }) {
  return guarded('el resumen de laboratorios', async () => {
    if (!ctx.canSeeSubjects) {
      return (
        <Card labelledBy="inicio-laboratorios" title="Laboratorios" subtitle="Revisión de resultados del sitio.">
          <p className="text-b-help text-alphi-inkmuted">Tu rol no tiene acceso a datos de sujetos.</p>
        </Card>
      )
    }
    const [pending, outcomes] = await Promise.all([countPendingLabWork(ctx.orgId, ctx.studyScope), labOutcomes30d(ctx.orgId, ctx.studyScope, new Date())])
    const cells = [
      { value: pending, label: 'pendientes' },
      { value: outcomes.confirmed, label: 'confirmados (30 días)' },
      { value: outcomes.rejected, label: 'rechazados (30 días)' },
    ]
    return (
      <Card
        labelledBy="inicio-laboratorios"
        title="Laboratorios"
        subtitle="Revisión de resultados del sitio."
        action={<ButtonLink href="/laboratorios">Revisar labs</ButtonLink>}
      >
        <dl className="grid grid-cols-3 divide-x divide-alphi-linesoft">
          {cells.map((cell) => (
            <div key={cell.label} className="px-3 first:pl-0">
              <dd className="text-b-figure tabular-nums text-alphi-ink">{number.format(cell.value)}</dd>
              <dt className="mt-1 text-b-help text-alphi-inkmuted">{cell.label}</dt>
            </div>
          ))}
        </dl>
      </Card>
    )
  })
}

async function SatelliteCard({
  ctx,
  module,
  id,
  title,
  subtitle,
}: {
  ctx: OsContext
  module: 'viaticos' | 'operacion'
  id: string
  title: string
  subtitle: string
}) {
  return guarded(title, async () => (
    <ModuleCard id={id} title={title} subtitle={subtitle} result={await loadModuleSummary(module, ctx.userId, ctx.orgId)} />
  ))
}

export default async function InicioPage() {
  if (!isOsEnabled()) notFound()
  const ctx = await getOsContext()

  if (!ctx) {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-5">
        <Suspense fallback={<Skeleton className="h-32" />}>
          <Greeting />
        </Suspense>
        <EmptyState
          title="Elegí una organización para empezar"
          detail="El Inicio muestra los datos de la organización activa. Elegila desde el selector de arriba o creá tu primer estudio."
          action={<ButtonLink href="/studies" variant="solid">Ir a Protocolos</ButtonLink>}
        />
      </div>
    )
  }

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-5">
      <Suspense fallback={<Skeleton className="h-32" />}>
        <Greeting />
      </Suspense>

      {/* Aparece solo si la persona tiene alguna grabación retirada de un sujeto (D24). */}
      <UnassignedAudiosPanel variant="inicio" />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Suspense fallback={<Skeleton />}>
          <TodayTurnsStat ctx={ctx} />
        </Suspense>
        <Suspense fallback={<Skeleton />}>
          <PendingLabsStat ctx={ctx} />
        </Suspense>
        <Suspense fallback={<Skeleton />}>
          <OpenQueriesStat ctx={ctx} />
        </Suspense>
        <Suspense fallback={<Skeleton />}>
          <ActiveStudiesStat ctx={ctx} />
        </Suspense>
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card
          labelledBy="jornada-de-hoy"
          title="Jornada de hoy"
          subtitle="Turnos programados en el sitio."
          action={<ButtonLink href="/agenda">Ver agenda</ButtonLink>}
        >
          <Suspense fallback={<Skeleton className="h-40" />}>
            <TodayAgenda ctx={ctx} />
          </Suspense>
        </Card>
        <Suspense fallback={<Skeleton className="h-64" />}>
          <PriorityList ctx={ctx} />
        </Suspense>
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <Suspense fallback={<Skeleton className="h-64" />}>
          <ProtocolIntelligenceCard ctx={ctx} />
        </Suspense>
        <Suspense fallback={<Skeleton className="h-64" />}>
          <ConsultaAsistidaCard ctx={ctx} />
        </Suspense>
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-3">
        <Suspense fallback={<Skeleton className="h-40" />}>
          <LabsCard ctx={ctx} />
        </Suspense>
        <Suspense fallback={<Skeleton className="h-40" />}>
          <SatelliteCard ctx={ctx} module="operacion" id="inicio-flujo" title="Flujo del site" subtitle="Estado operativo y cumplimiento." />
        </Suspense>
        <Suspense fallback={<Skeleton className="h-40" />}>
          <SatelliteCard ctx={ctx} module="viaticos" id="inicio-viaticos" title="Viáticos" subtitle="Solicitudes y rendiciones, en USD." />
        </Suspense>
      </div>
    </div>
  )
}
