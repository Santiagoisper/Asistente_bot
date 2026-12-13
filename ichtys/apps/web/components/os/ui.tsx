import Link from 'next/link'
import type { ReactNode } from 'react'
import type { StatusTone } from '../../lib/os/module-status'

/**
 * Piezas compartidas del OS con la familia b-* del rediseño «Índigo de
 * guardia». Pares de contraste verificados por el Reviewer: accent sobre
 * accenttint N6 7,11 · warning sobre warningsoft N8 6,96 · danger sobre
 * dangersoft N10 5,92 · disabled sobre disabledbg N11 5,08 · inkmuted sobre
 * band N12 7,35 · onaccent sobre accent N7 8,58.
 */

export const focusRing =
  'focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus'

export const cardClass = 'b-card p-5'

const TONE_CLASS: Record<StatusTone | 'soon' | 'info', string> = {
  ok: 'bg-alphi-accenttint text-alphi-accent',
  idle: 'bg-alphi-disabledbg text-alphi-disabled',
  warn: 'bg-alphi-warningsoft text-alphi-warning',
  error: 'bg-alphi-dangersoft text-alphi-danger',
  soon: 'bg-alphi-warningsoft text-alphi-warning',
  info: 'bg-alphi-band text-alphi-inkmuted',
}

export function Pill({ tone, children }: { tone: StatusTone | 'soon' | 'info'; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-[13px] font-bold ${TONE_CLASS[tone]}`}>
      {children}
    </span>
  )
}

export function Card({
  title,
  subtitle,
  action,
  labelledBy,
  children,
  className,
}: {
  title: string
  subtitle?: string
  action?: ReactNode
  labelledBy: string
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`b-card ${className ?? ''}`} aria-labelledby={labelledBy}>
      <div className="b-card-head flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={labelledBy} className="text-b-h2 text-alphi-ink">
            {title}
          </h2>
          {subtitle ? <p className="mt-0.5 text-b-help text-alphi-inkmuted">{subtitle}</p> : null}
        </div>
        {action}
      </div>
      <div className="b-card-body">{children}</div>
    </section>
  )
}

export function StatCard({
  label,
  value,
  note,
  icon,
  href,
}: {
  label: string
  /** Número ya formateado, o null cuando el dato todavía no existe. */
  value: string | null
  note: string
  icon: ReactNode
  href?: string
}) {
  const body = (
    <div className="flex items-center gap-4">
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-alphi-accenttint text-alphi-accent">{icon}</span>
      <div className="min-w-0">
        <p className="text-b-label text-alphi-ink">{label}</p>
        <p className="mt-0.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-b-figure leading-none tabular-nums text-alphi-ink">{value ?? '—'}</span>
          <span className="text-b-help text-alphi-inkmuted">{note}</span>
        </p>
      </div>
    </div>
  )
  const className = 'b-card block p-5'
  return href ? (
    <Link href={href} className={`${className} transition-shadow hover:shadow-b-lift ${focusRing}`}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  )
}

export function EmptyState({ title, detail, action }: { title: string; detail: string; action?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-alphi-line bg-alphi-band px-4 py-6 text-center">
      <p className="text-b-label text-alphi-ink">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-b-help text-alphi-inkmuted">{detail}</p>
      {action ? <div className="mt-3 flex justify-center">{action}</div> : null}
    </div>
  )
}

export function LoadError({ what }: { what: string }) {
  return (
    <p role="status" className="rounded-lg bg-alphi-dangersoft px-4 py-3 text-sm font-bold text-alphi-danger">
      No se pudo cargar {what}. Recargá la página; si sigue, avisá a soporte.
    </p>
  )
}

export function ButtonLink({
  href,
  children,
  variant = 'outline',
  external,
}: {
  href: string
  children: ReactNode
  variant?: 'solid' | 'outline'
  external?: boolean
}) {
  const className = variant === 'solid' ? 'b-btn b-btn-m b-btn-primary' : 'b-btn b-btn-m b-btn-secondary'
  return external ? (
    <a href={href} className={className} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ) : (
    <Link href={href} className={className}>
      {children}
    </Link>
  )
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-b-h1 text-alphi-ink">{title}</h1>
        <p className="mt-1 text-b-help text-alphi-inkmuted">{subtitle}</p>
      </div>
      {action}
    </div>
  )
}
