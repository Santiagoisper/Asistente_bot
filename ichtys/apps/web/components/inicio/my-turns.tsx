import Link from 'next/link'
import { KIND_LABELS, STATUS_LABELS } from '../../lib/agenda/agenda-schema'
import { dayLabel } from '../../lib/agenda/agenda-time'
import { daySummary } from '../../lib/agenda/agenda-view'
import { groupTurnsByDay, type TurnsView } from '../../lib/agenda/my-turns'
import { Pill } from '../os/ui'
import type { AgendaCard } from '../../lib/agenda/agenda-view'

const tabClass = (active: boolean) =>
  `inline-flex min-h-9 items-center rounded-full px-3 text-sm font-semibold focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-alphi-focus ${
    active ? 'bg-alphi-ink text-white' : 'bg-alphi-band text-alphi-ink hover:bg-alphi-linesoft'
  }`

/**
 * «Mis turnos»: los turnos de hoy y de los próximos días, un desplegable por día. El selector son
 * dos enlaces (la elección viaja en la dirección), así no hace falta nada del lado del navegador.
 */
export function MyTurns({ cards, view, today }: { cards: AgendaCard[]; view: TurnsView; today: string }) {
  const days = groupTurnsByDay(cards)
  return (
    <div className="flex flex-col gap-3">
      <nav aria-label="Qué turnos ver" className="flex flex-wrap gap-2">
        <Link href="/inicio" aria-current={view === 'mine' ? 'page' : undefined} className={tabClass(view === 'mine')}>
          Mis turnos
        </Link>
        <Link href="/inicio?turnos=todos" aria-current={view === 'all' ? 'page' : undefined} className={tabClass(view === 'all')}>
          Todos los turnos del estudio
        </Link>
      </nav>
      {days.length === 0 ? (
        <p className="rounded-xl bg-alphi-band px-4 py-3 text-sm text-alphi-ink">
          {view === 'mine'
            ? 'No tenés turnos asignados en los próximos días. Cuando te asignen uno, aparece acá.'
            : 'No hay turnos en los próximos días.'}{' '}
          <Link href="/agenda" className="font-semibold underline">Ir a la agenda</Link>
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {days.map(({ day, cards: dayCards }) => (
            <details key={day} open={day === today} className="rounded-xl border border-alphi-linesoft">
              <summary className="flex min-h-11 cursor-pointer flex-wrap items-center justify-between gap-2 px-3 py-2 text-[15px] font-semibold text-alphi-ink">
                <span>{day === today ? `Hoy · ${dayLabel(day)}` : dayLabel(day)}</span>
                <span className="text-sm font-normal text-alphi-inkmuted">{daySummary(dayCards)}</span>
              </summary>
              <ol className="flex flex-col px-1 pb-2">
                {dayCards.map((card) => (
                  <li key={card.id}>
                    <Link href={`/agenda?dia=${card.day}`} className="flex min-h-11 items-center justify-between gap-3 rounded-xl px-3 py-2 hover:bg-alphi-band focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-alphi-focus">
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
            </details>
          ))}
        </div>
      )}
    </div>
  )
}
