import Link from 'next/link'
import type { ReactNode } from 'react'
import { AlphiLogo } from '../ui/alphi-logo'
import { IchtysLogo } from '../ui/ichtys-logo'

const NAV = [
  { href: '/pricing', label: 'Precios' },
  { href: '/trust', label: 'Trust Center' },
  { href: '/roi', label: 'ROI' },
  { href: '/terms', label: 'Términos' },
  { href: '/privacy', label: 'Privacidad' },
] as const

const DEMO_MAILTO = 'mailto:sisbert@cinme.com.ar?subject=Demo%20ALPHI%20Ichtys'

interface MarketingShellProps {
  children: ReactNode
  eyebrow?: string
  title?: string
  description?: string
  heroSize?: 'default' | 'compact'
}

/**
 * Marco público de ALPHI — propuesta B «Índigo de guardia» (docs/rediseno-b-sensacion.md).
 * La página descansa sobre la retícula de puntos al 8 % (b-reticula-page); la
 * cabecera y el pie son banda blanca con la retícula al 15 % (b-header/b-reticula).
 * El eyebrow accent sobre la retícula de página es el par N3 (5,20:1, AA —
 * repetición independiente del Reviewer 13/12).
 */
export function MarketingShell({ children, eyebrow, title, description, heroSize = 'default' }: MarketingShellProps) {
  return (
    <div className="min-h-screen b-reticula-page">
      <header className="b-header">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4">
          <Link href="/sign-in" className="flex items-center gap-3">
            {/* showLink=false: este logo ya está dentro del <Link> del header.
                Con el default (showLink=true) quedaba un <a> anidado dentro
                de otro <a> — HTML inválido que el navegador reestructura
                distinto a como lo espera React, y produce un mismatch de
                hidratación (error #418) apenas carga la página. */}
            <IchtysLogo height={26} showLink={false} />
            <span className="text-alphi-line" aria-hidden="true">
              ×
            </span>
            <AlphiLogo variant="full" height={28} theme="light" />
          </Link>
          <nav className="hidden items-center gap-1 md:flex">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="b-nav-item hover:text-alphi-accent"
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <Link href={DEMO_MAILTO} className="b-btn b-btn-s b-btn-primary">
            Solicitar demo
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-12">
        {(eyebrow || title || description) && (
          <header className="mb-10">
            {eyebrow && (
              <p className="text-xs font-bold uppercase tracking-widest text-alphi-accent">
                {eyebrow}
              </p>
            )}
            {title && (
              <h1
                className={`mt-3 text-alphi-ink ${heroSize === 'compact' ? 'text-[2rem] leading-[2.375rem]' : 'text-b-h1'}`}
              >
                {title}
              </h1>
            )}
            {description && (
              <p className="mt-3 text-b-body leading-relaxed text-alphi-inkmuted">{description}</p>
            )}
          </header>
        )}
        {children}
      </main>

      <footer className="b-reticula border-t border-alphi-line py-8">
        <div className="mx-auto flex max-w-5xl flex-col items-center gap-4 px-6 text-center text-xs text-alphi-inkmuted md:flex-row md:justify-between">
          <div className="flex flex-wrap items-center justify-center gap-3">
            <IchtysLogo height={22} showLink />
            <span className="text-alphi-inkmuted/60">presenta</span>
            <AlphiLogo variant="icon" height={22} />
          </div>
          <p>© 2026 · MVP pre-validación · Sin PHI real en producción</p>
          <div className="flex flex-wrap justify-center gap-4">
            {NAV.map((item) => (
              <Link key={item.href} href={item.href} className="hover:text-alphi-accent">
                {item.label}
              </Link>
            ))}
            <Link
              href="/sign-in"
              className="font-bold text-alphi-accent hover:text-alphi-accenthover"
            >
              Acceder
            </Link>
          </div>
        </div>
      </footer>
    </div>
  )
}

export { DEMO_MAILTO }
