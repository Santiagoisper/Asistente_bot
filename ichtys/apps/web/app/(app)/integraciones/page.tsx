import { notFound } from 'next/navigation'
import { OS_MODULES } from '@ichtys/integrations'
import { OrgConfigForm } from '../../../components/os/org-config-form'
import { ButtonLink, Card, EmptyState, PageHeader, Pill } from '../../../components/os/ui'
import { isOsEnabled } from '../../../lib/flags'
import { getOsContext } from '../../../lib/os/context'
import { formatDateTime } from '../../../lib/os/date-time'
import { MODULE_ROUTES, MODULE_TITLES, statusCopy } from '../../../lib/os/module-status'
import { loadOrgIntegrations } from '../../../lib/os/org-integrations'
import { loadOrgTimeZoneSetting } from '../../../lib/os/org-settings'
import { loadModuleSummary } from '../../../lib/os/summaries'

export const dynamic = 'force-dynamic'

export default async function IntegracionesPage() {
  if (!isOsEnabled()) notFound()
  const ctx = await getOsContext()
  const header = (
    <PageHeader
      title="Integraciones"
      subtitle="Estado del enlace entre el OS y cada sistema. El OS solo lee; no escribe en ninguno."
      action={<ButtonLink href="/integraciones">Volver a comprobar</ButtonLink>}
    />
  )

  if (!ctx?.canAdministerOrg) {
    return (
      <div className="mx-auto flex max-w-5xl flex-col gap-5">
        {header}
        <EmptyState title="Solo para administradores" detail="El estado de las integraciones lo ve quien administra la organización." />
      </div>
    )
  }

  const results = await Promise.all(OS_MODULES.map((module) => loadModuleSummary(module, ctx.userId, ctx.orgId)))
  // Si la configuración no se puede leer, el formulario arranca vacío: guardar la vuelve a crear.
  const rows = await loadOrgIntegrations(ctx.orgId).catch(() => [])
  const zone = await loadOrgTimeZoneSetting(ctx.orgId)
  const moduleForms = OS_MODULES.map((module) => {
    const row = rows.find((candidate) => candidate.category === 'module' && candidate.integrationKey === module)
    return { module, title: MODULE_TITLES[module], baseUrl: row?.baseUrl ?? '', enabled: row?.enabled ?? false }
  })

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      {header}
      <Card labelledBy="integraciones-estado" title="Sistemas enlazados">
        <ul className="divide-y divide-alphi-linesoft">
          {results.map((result) => {
            const copy = statusCopy(result.status)
            return (
              <li key={result.module} className="flex flex-wrap items-center justify-between gap-3 py-4">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-alphi-ink">{MODULE_TITLES[result.module]}</p>
                  <p className="text-sm text-alphi-inkmuted">{copy.hint}</p>
                  <p className="mt-1 text-xs text-alphi-inkmuted">
                    {result.status === 'not_configured'
                      ? 'Esta organización no tiene este módulo conectado.'
                      : result.status === 'installation_not_ready'
                        ? 'No se hizo ningún pedido al sistema.'
                        : `Última comprobación: ${formatDateTime(result.fetchedAt, zone.effective)}`}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <Pill tone={copy.tone}>{copy.label}</Pill>
                  <ButtonLink href={MODULE_ROUTES[result.module]}>Ver módulo</ButtonLink>
                </div>
              </li>
            )
          })}
        </ul>
      </Card>
      <Card title="Configuración del centro" subtitle="Qué módulos tiene conectados este centro y en qué hora trabaja. Los cambios quedan registrados." labelledBy="configuracion-centro">
        <OrgConfigForm modules={moduleForms} timeZone={zone.own ?? ''} effectiveTimeZone={zone.effective} />
      </Card>
      <p className="text-sm text-alphi-inkmuted">
        Cada sistema se enlaza con su dirección y la clave pública del OS. Las credenciales no se cargan desde esta pantalla. El detalle del contrato está en{' '}
        <code className="rounded-sm bg-alphi-band px-1.5 py-0.5 text-xs">packages/integrations/README.md</code>.
      </p>
    </div>
  )
}
