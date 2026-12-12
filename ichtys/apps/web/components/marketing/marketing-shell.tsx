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
}

export function MarketingShell({ children, eyebrow, title, description }: MarketingShellProps) {
  return (
    <div className="min-h-screen bg-alphi-slate">
      <header className="border-b border-alphi-border bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-6 py-4">
          <Link href="/sign-in" className="flex items-center gap-3">
            {/* showLink=false: este logo ya está dentro del <Link> del header.
                Con el default (showLink=true) quedaba un <a> anidado dentro
                de otro <a> — HTML inválido que el navegador reestructura
                distinto a como lo espera React, y produce un mismatch de
                hidratación (error #418) apenas carga la página. */}
            <IchtysLogo height={26} showLink={false} />
            <span className="text-alphi-muted/40" aria-hidden="true">
              ×
            </span>
            <AlphiLogo variant="full" height={28} theme="light" />
          </Link>
          <nav className="hidden items-center gap-5 text-xs font-medium text-alphi-muted md:flex">
            {NAV.map((item) => (
              <Link key={item.href} href={item.href} className="hover:text-alphi-teal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus">
                {item.label}
              </Link>
            ))}
          </nav>
          <Link
            href={DEMO_MAILTO}
            className="rounded-md bg-alphi-teal px-3 py-1.5 text-xs font-semibold text-white hover:bg-alphi-navy focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus"
          >
            Solicitar demo
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-12">
        {(eyebrow || title || description) && (
          <header className="mb-10">
            {eyebrow && (
              <p className="text-label uppercase tracking-widest text-alphi-teal">{eyebrow}</p>
            )}
            {title && <h1 className="mt-2 text-display text-alphi-navy">{title}</h1>}
            {description && (
              <p className="mt-3 text-sm leading-relaxed text-alphi-muted">{description}</p>
            )}
          </header>
        )}
        {children}
      </main>

      <footer className="border-t border-alphi-border bg-white py-8">
        <div className="mx-auto flex max-w-5xl flex-col items-center gap-4 px-6 text-center text-xs text-alphi-muted md:flex-row md:justify-between">
          <div className="flex flex-wrap items-center justify-center gap-3">
            <IchtysLogo height={22} showLink />
            <span className="text-alphi-muted/50">presenta</span>
            <AlphiLogo variant="icon" height={22} />
          </div>
          <p>© 2026 · MVP pre-validación · Sin PHI real en producción</p>
          <div className="flex flex-wrap justify-center gap-4">
            {NAV.map((item) => (
              <Link key={item.href} href={item.href} className="hover:text-alphi-teal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus">
                {item.label}
              </Link>
            ))}
            <Link href="/sign-in" className="font-semibold text-alphi-teal hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-alphi-focus">
              Acceder
            </Link>
          </div>
        </div>
      </footer>
    </div>
  )
}

export { DEMO_MAILTO }
