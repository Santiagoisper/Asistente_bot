import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Teléfono — consulta',
  robots: { index: false, follow: false },
}

/** Pantalla pública del QR: mobile-first, sin menú ni cuenta. */
export default function PhoneLinkLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-alphi-slate text-alphi-navy antialiased">{children}</div>
}