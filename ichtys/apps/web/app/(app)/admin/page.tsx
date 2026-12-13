import { ROLES, roleSatisfies, type Role } from '@ichtys/auth/roles'
import { allows } from '@ichtys/auth/functions'
import { studyScopeFilter, studyScopeOrOrgLevelFilter } from '@ichtys/auth/study-scope'
import { and, db, eq, studies, documents, documentVersions, auditLogs } from '@ichtys/db'
import { getOsContext } from '../../../lib/os/context'
import { formatDateTimeWithZone } from '../../../lib/os/date-time'
import { loadOrgTimeZone } from '../../../lib/os/org-settings'

/** Comprobación histórica: administrador del estudio o de la organización. */
const couldAdminister = (role: Role): boolean => roleSatisfies(role, ROLES.STUDY_ADMIN)

export default async function AdminPage() {
  const ctx = await getOsContext()

  if (!ctx) {
    return (
      <section className="mx-auto max-w-3xl space-y-4">
        <h1 className="text-b-h1 text-alphi-ink">Administración</h1>
        <p className="text-b-help text-alphi-inkmuted">No hay una organización activa en la sesión.</p>
      </section>
    )
  }

  // Por rol en modo `open`; en modo estricto, por la capacidad de administrar
  // accesos de la organización (Dirección de Operaciones, administración de la
  // plataforma). Un Study Coordinator ya no entra solo por su rol histórico.
  if (!allows(ctx.access, 'access.manage_org', couldAdminister)) {
    return (
      <section className="mx-auto max-w-3xl space-y-4">
        <h1 className="text-b-h1 text-alphi-ink">Administración</h1>
        <p className="b-alert b-alert-warning px-4 py-3 text-sm" role="status">
          No tenés permiso para ver la administración de la organización.
        </p>
      </section>
    )
  }

  // Listas y contadores respetan el alcance: quien administra la plataforma sin
  // ser parte de ningún estudio (M12) no ve estudios ni documentos, y del
  // registro de auditoría solo ve los eventos de la organización.
  const org = { id: ctx.orgId }
  const scope = ctx.studyScope

  const studyList = await db.query.studies.findMany({
    where: and(eq(studies.organizationId, org.id), studyScopeFilter(scope, studies.id)),
    orderBy: (s, { desc: descBy }) => [descBy(s.createdAt)],
  })

  const docs = await db.query.documents.findMany({
    where: and(eq(documents.organizationId, org.id), studyScopeFilter(scope, documents.studyId)),
    orderBy: (d, { desc: descBy }) => [descBy(d.createdAt)],
  })

  const versions = await db.query.documentVersions.findMany({
    where: and(eq(documentVersions.organizationId, org.id), studyScopeFilter(scope, documentVersions.studyId)),
    orderBy: (v, { desc: descBy }) => [descBy(v.createdAt)],
  })

  const latestVersionByDocumentId = new Map<string, (typeof versions)[number]>()
  for (const version of versions) {
    if (!latestVersionByDocumentId.has(version.documentId)) {
      latestVersionByDocumentId.set(version.documentId, version)
    }
  }

  const recentAudit = await db.query.auditLogs.findMany({
    where: and(
      eq(auditLogs.organizationId, org.id),
      studyScopeOrOrgLevelFilter(scope, auditLogs.studyId),
    ),
    orderBy: (a, { desc: descBy }) => [descBy(a.createdAt)],
    limit: 50,
  })
  // La hora del centro: la zona de la organización, la misma de la Agenda.
  const timeZone = await loadOrgTimeZone(org.id)

  return (
    <section className="mx-auto max-w-5xl space-y-6">
      <h1 className="text-b-h1 text-alphi-ink">Administración</h1>
      <p className="text-b-help text-alphi-inkmuted">
        Gestión de organización, estudios, documentos y usuarios.
      </p>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-[14px] bg-alphi-band px-4 py-3">
          <p className="text-b-label uppercase tracking-wide text-alphi-inkmuted">Estudios</p>
          <p className="mt-1 text-b-figure tabular-nums text-alphi-ink">{studyList.length}</p>
        </div>
        <div className="rounded-[14px] bg-alphi-band px-4 py-3">
          <p className="text-b-label uppercase tracking-wide text-alphi-inkmuted">Documentos</p>
          <p className="mt-1 text-b-figure tabular-nums text-alphi-ink">{docs.length}</p>
        </div>
        <div className="rounded-[14px] bg-alphi-band px-4 py-3">
          <p className="text-b-label uppercase tracking-wide text-alphi-inkmuted">Eventos de auditoría</p>
          <p className="mt-1 text-b-figure tabular-nums text-alphi-ink">{recentAudit.length}</p>
        </div>
      </div>

      <div className="b-card overflow-hidden">
        <div className="border-b border-alphi-line px-4 py-3">
          <h2 className="text-b-h2 text-alphi-ink">Estado documental por estudio</h2>
        </div>
        <div className="divide-y divide-alphi-linesoft">
          {studyList.map((study) => {
            const studyDocs = docs.filter((d) => d.studyId === study.id)
            const readyCount = studyDocs.filter((d) => latestVersionByDocumentId.get(d.id)?.status === 'ready').length
            const processingCount = studyDocs.filter((d) => latestVersionByDocumentId.get(d.id)?.status === 'processing').length
            const errorCount = studyDocs.filter((d) => latestVersionByDocumentId.get(d.id)?.status === 'error').length
            return (
              <div key={study.id} className="px-4 py-3 text-sm">
                <p className="font-medium text-alphi-ink">{study.name}</p>
                <p className="text-xs text-alphi-inkmuted">
                  total: {studyDocs.length} · listos: {readyCount} · procesando: {processingCount} · con error: {errorCount}
                </p>
              </div>
            )
          })}
          {studyList.length === 0 ? (
            <p className="px-4 py-3 text-sm text-alphi-inkmuted">No hay estudios creados en esta organización.</p>
          ) : null}
        </div>
      </div>

      <div className="b-card overflow-hidden">
        <div className="border-b border-alphi-line px-4 py-3">
          <h2 className="text-b-h2 text-alphi-ink">Auditoría reciente (solo lectura)</h2>
        </div>
        <div className="max-h-96 overflow-x-auto overflow-y-auto">
          <table className="b-table w-full min-w-[480px] table-fixed text-left text-xs">
            <colgroup>
              <col className="w-[30%]" />
              <col className="w-[30%]" />
              <col className="w-[40%]" />
            </colgroup>
            <thead className="sticky top-0">
              <tr>
                <th className="px-3 py-2">Fecha</th>
                <th className="px-3 py-2">Acción</th>
                <th className="px-3 py-2">Recurso</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-alphi-linesoft bg-alphi-surface">
              {recentAudit.map((entry) => (
                <tr key={entry.id}>
                  <td className="px-3 py-2 align-top text-alphi-ink">{formatDateTimeWithZone(entry.createdAt, timeZone)}</td>
                  <td className="px-3 py-2 align-top text-alphi-ink wrap-break-word">{entry.action}</td>
                  <td className="px-3 py-2 align-top text-alphi-inkmuted wrap-break-word">{entry.resourceType ?? '—'}:{entry.resourceId ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {recentAudit.length === 0 ? (
            <p className="px-4 py-3 text-sm text-alphi-inkmuted">No hay eventos de auditoría para mostrar.</p>
          ) : null}
        </div>
      </div>
    </section>
  )
}
