import { notFound } from 'next/navigation'
import { PickSubjectPanel } from '../../../components/dictation/pick-subject-panel'
import { UnassignedAudiosPanel } from '../../../components/dictation/unassigned-audios-panel'
import { ButtonLink, Card, EmptyState, LoadError, PageHeader } from '../../../components/os/ui'
import { KIND_LABELS } from '../../../lib/agenda/agenda-schema'
import { listAgendaDay } from '../../../lib/agenda/agenda-service'
import { dayKeyInZone } from '../../../lib/agenda/agenda-time'
import { toAgendaCard } from '../../../lib/agenda/agenda-view'
import { listDictatableSubjects, type DictatableSubject } from '../../../lib/dictation/pick-subject'
import { isOsEnabled } from '../../../lib/flags'
import { getOsContext } from '../../../lib/os/context'
import { loadOrgTimeZone } from '../../../lib/os/org-settings'

export const dynamic = 'force-dynamic'

/**
 * Entrada al dictado de voz. El panel para grabar vive en la ficha de cada sujeto (el audio siempre
 * queda atado a un sujeto), así que acá se elige a quién dictar: los turnos de hoy con su sujeto y,
 * debajo, el buscador de cualquier paciente del alcance. Solo se listan sujetos si quien mira puede
 * verlos (listAgenda devuelve subjectId null si no; el buscador directamente no se dibuja).
 */
export default async function DictadoPage() {
  if (!isOsEnabled()) notFound()
  const ctx = await getOsContext()
  if (!ctx) {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-5">
        <PageHeader title="Dictado" subtitle="Grabá o subí un audio y revisá el texto antes de guardarlo." />
        <EmptyState title="Elegí una organización" detail="Para dictar necesitás tener una organización activa." />
      </div>
    )
  }

  let rows: Array<{ id: string; href: string; time: string; label: string }> | null = null
  try {
    const timeZone = await loadOrgTimeZone(ctx.orgId)
    const entries = await listAgendaDay({ orgId: ctx.orgId, scope: ctx.studyScope, dayKey: dayKeyInZone(new Date(), timeZone), timeZone, includeSubjects: ctx.canSeeSubjects })
    rows = entries
      .filter((e) => e.subjectId !== null && e.status !== 'cancelled')
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
      .map((e) => {
        const card = toAgendaCard(e, timeZone)
        return {
          id: e.id,
          href: `/studies/${e.studyId}/subjects/${e.subjectId}`,
          time: card.time,
          label: [card.subjectCode, card.studyLabel, KIND_LABELS[card.kind]].filter(Boolean).join(' · '),
        }
      })
  } catch {
    rows = null
  }

  // Consulta aparte de la agenda: que un fallo no vacíe la otra lista (dato faltante ≠ vacío).
  let pickSubjects: DictatableSubject[] | null = null
  if (ctx.canSeeSubjects) {
    try {
      pickSubjects = await listDictatableSubjects(ctx.orgId, ctx.studyScope)
    } catch {
      pickSubjects = null
    }
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <PageHeader title="Dictado" subtitle="Grabá o subí un audio en la ficha del sujeto y revisá el texto antes de guardarlo." />
      <Card labelledBy="dictado-hoy" title="A quién dictar hoy" subtitle="Turnos de hoy con su sujeto. Elegí uno para abrir su ficha, donde está el dictado.">
        {rows === null ? (
          <LoadError what="los turnos de hoy" />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No hay turnos con sujeto hoy"
            detail={ctx.canSeeSubjects ? 'Usá el buscador de abajo para dictar sobre cualquier paciente.' : 'Para dictar sobre otro sujeto, abrilo desde su protocolo.'}
            action={ctx.canSeeSubjects ? undefined : <ButtonLink href="/studies" variant="solid">Ir a Protocolos</ButtonLink>}
          />
        ) : (
          <ol className="flex flex-col">
            {rows.map((row) => (
              <li key={row.id}>
                <a href={row.href} className="flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 hover:bg-alphi-band focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-alphi-focus">
                  <span className="w-12 shrink-0 text-b-data tabular-nums text-alphi-ink">{row.time}</span>
                  <span className="min-w-0 truncate text-[15px] font-semibold text-alphi-ink">{row.label || 'Turno'}</span>
                </a>
              </li>
            ))}
          </ol>
        )}
      </Card>
      {ctx.canSeeSubjects ? (
        <Card labelledBy="dictado-buscar" title="Buscar otro paciente" subtitle="Por código de sujeto o protocolo. El dictado se graba en la ficha del paciente.">
          {pickSubjects === null ? (
            <LoadError what="la lista de pacientes" />
          ) : pickSubjects.length === 0 ? (
            <EmptyState
              title="Todavía no hay pacientes"
              detail="Creá el primero desde su protocolo y volvé para dictar."
              action={<ButtonLink href="/studies" variant="solid">Ir a Protocolos</ButtonLink>}
            />
          ) : (
            <PickSubjectPanel subjects={pickSubjects} />
          )}
        </Card>
      ) : null}
      <UnassignedAudiosPanel variant="page" />
    </div>
  )
}
