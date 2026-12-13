import Link from 'next/link'
import { redirect } from 'next/navigation'
import { IconoB } from '../../../components/b/icons'
import { isOsEnabled } from '../../../lib/flags'
import { studyScopeFilter, type StudyScope } from '@ichtys/auth/study-scope'
import { and, conversations, db, eq, studies, documents } from '@ichtys/db'
import { getOsContext } from '../../../lib/os/context'
import { readConversationTitle } from '../../../lib/chat/persistence'

/** Todo filtra por organización y por el alcance de la persona (en modo estricto, solo sus estudios). */
async function getDashboardData(org: { id: string }, userId: string, scope: StudyScope) {
  const studyRows = await db.query.studies.findMany({
    where: and(eq(studies.organizationId, org.id), studyScopeFilter(scope, studies.id)),
    orderBy: (s, ops) => [ops.desc(s.createdAt)],
    limit: 6,
  })

  const convRows = await db.query.conversations.findMany({
    where: and(
      eq(conversations.organizationId, org.id),
      eq(conversations.userId, userId),
      studyScopeFilter(scope, conversations.studyId),
    ),
    orderBy: (c, ops) => [ops.desc(c.updatedAt)],
    limit: 5,
  })

  const allDocs = await db.query.documents.findMany({
    where: and(eq(documents.organizationId, org.id), studyScopeFilter(scope, documents.studyId)),
  })

  return { studyList: studyRows, recentConversations: convRows, docCount: allDocs.length }
}

const STUDY_STATUS_LABEL: Record<string, string> = {
  active: 'Activo',
  closed: 'Cerrado',
  archived: 'Archivado',
}

function formatRelative(date: Date): string {
  const diff = Date.now() - date.getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'ahora mismo'
  if (mins < 60) return `hace ${mins} min`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `hace ${hrs}h`
  const days = Math.floor(hrs / 24)
  if (days === 1) return 'ayer'
  return `hace ${days} dias`
}

export default async function DashboardPage() {
  // Con la cáscara del OS encendida, la pantalla de inicio es /inicio.
  if (isOsEnabled()) redirect('/inicio')

  const ctx = await getOsContext()

  const data = ctx
    ? await getDashboardData({ id: ctx.orgId }, ctx.userId, ctx.studyScope)
    : { studyList: [], recentConversations: [], docCount: 0 }

  const { studyList, recentConversations, docCount } = data
  const activeStudies = studyList.filter((s) => s.status === 'active').length

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="b-card bg-alphi-accent px-6 py-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-widest text-alphi-onaccent">
              ALPHI - Clinical Document Intelligence
            </p>
            <h1 className="text-b-h1 text-alphi-onaccent">Bienvenido de vuelta</h1>
            <p className="mt-1 text-sm text-alphi-onaccent">
              Consulta protocolos, manuales y SOPs con citas exactas al documento fuente.
            </p>
          </div>
          <div className="hidden shrink-0 gap-6 md:flex">
            <DashStat value={activeStudies} label="Estudios activos" />
            <DashStat value={docCount} label="Docs indexados" />
            <DashStat value={recentConversations.length} label="Consultas recientes" />
          </div>
        </div>
      </div>

      <div className="b-alert b-alert-warning" role="status">
        <IconoB nombre="avisoambar" size={20} className="mt-0.5 shrink-0 text-alphi-warning" />
        <p className="text-sm leading-relaxed">
          <strong className="b-alert-title">Recordatorio GCP:</strong>{' '}
          ALPHI responde exclusivamente desde documentos cargados. Ante cualquier duda clínica
          o de seguridad, consultar siempre la versión vigente del protocolo aprobado por el Comité de Ética.
        </p>
      </div>

      <div className="grid min-w-0 gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-3 lg:col-span-2">
          <div className="flex items-center justify-between">
            <h2 className="text-b-h2 text-alphi-ink">Mis estudios</h2>
            <Link href="/studies" className="b-link text-sm font-bold hover:underline">
              Ver todos
            </Link>
          </div>

          {studyList.length === 0 ? (
            <div className="b-card p-8 text-center">
              <p className="text-sm font-bold text-alphi-ink">Sin estudios todavía</p>
              <p className="mt-1 text-xs text-alphi-inkmuted">
                Creá tu primer estudio y subí el protocolo para empezar.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {studyList.map((study) => (
                <Link
                  key={study.id}
                  href={`/studies/${study.id}/chat`}
                  className="b-card group flex items-center justify-between px-4 py-3 transition-shadow hover:shadow-b-lift"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-bold text-alphi-ink transition-colors group-hover:text-alphi-accent">
                      {study.name}
                    </p>
                    {study.protocolNumber && (
                      <p className="mt-0.5 font-mono text-xs text-alphi-inkmuted">{study.protocolNumber}</p>
                    )}
                  </div>
                  <div className="ml-3 flex shrink-0 items-center gap-3">
                    <span className={[
                      'b-chip',
                      study.status === 'active' ? 'b-chip-ok' : 'b-chip-retirado',
                    ].join(' ')}>
                      {STUDY_STATUS_LABEL[study.status] ?? study.status}
                    </span>
                    <span className="text-alphi-inkmuted transition-colors group-hover:text-alphi-accent">&rarr;</span>
                  </div>
                </Link>
              ))}
            </div>
          )}

          <Link href="/studies" className="b-btn b-btn-m b-btn-secondary mt-1 w-full justify-center">
            + Nuevo estudio
          </Link>
        </div>

        <div className="min-w-0 space-y-3">
          <h2 className="text-b-h2 text-alphi-ink">Consultas recientes</h2>

          {recentConversations.length === 0 ? (
            <div className="b-card p-4 text-center">
              <p className="text-sm text-alphi-inkmuted">
                Sin consultas previas. Abrí un estudio y empezá a preguntar.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {recentConversations.map((conv) => (
                <Link
                  key={conv.id}
                  href={`/studies/${conv.studyId}/chat?conversationId=${conv.id}`}
                  className="b-card group flex items-start gap-2 px-3 py-2.5 transition-shadow hover:shadow-b-lift"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-semibold text-alphi-ink transition-colors group-hover:text-alphi-accent">
                      {readConversationTitle(conv) ?? 'Consulta sin título'}
                    </p>
                    <p className="mt-0.5 text-xs text-alphi-inkmuted">{formatRelative(conv.updatedAt)}</p>
                  </div>
                </Link>
              ))}
            </div>
          )}

          <div className="b-card mt-4 space-y-2.5 p-4">
            <p className="text-b-section text-alphi-ink">Tips de consulta</p>
            {[
              '¿Cuáles son los criterios de exclusión?',
              '¿Qué medicación prohibida menciona el protocolo?',
              '¿Cuáles son las ventanas de visitas del SoA?',
              '¿Cómo proceso las muestras de PK?',
              '¿Cuál es el cronograma de reporte de un SAE?',
            ].map((tip) => (
              <p key={tip} className="border-l-2 border-alphi-linestrong pl-2 text-b-help leading-relaxed text-alphi-inkmuted">
                {tip}
              </p>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

function DashStat({ value, label }: { value: number; label: string }) {
  return (
    <div className="text-center">
      <p className="text-b-figure tabular-nums text-alphi-onaccent">{value}</p>
      <p className="mt-0.5 text-xs font-semibold text-alphi-onaccent">{label}</p>
    </div>
  )
}
