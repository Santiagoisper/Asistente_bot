import type { Metadata } from 'next'
import localFont from 'next/font/local'
import { ClerkProvider } from '@clerk/nextjs'
import './globals.css'

// Satoshi (13/12, propuesta B «Índigo de guardia»): self-host permitido por la
// ITF Free Font License 2.0 (texto completo en ichtys/docs/fonts/Satoshi-FFL.txt;
// self-host explícitamente autorizado en su sección 01). Se sirven los WOFF2
// OFICIALES tal cual — sin recortes ni conversión: la licencia prohíbe el
// subsetting y next/font/local no lo hace. Satoshi no tiene peso 600: donde el
// diseño B decía 600 se construye con 700, y el logo (lienzo: 800) va en 900.
const satoshi = localFont({
  src: [
    { path: './fonts/Satoshi-Regular.woff2', weight: '400', style: 'normal' },
    { path: './fonts/Satoshi-Medium.woff2', weight: '500', style: 'normal' },
    { path: './fonts/Satoshi-Bold.woff2', weight: '700', style: 'normal' },
    { path: './fonts/Satoshi-Black.woff2', weight: '900', style: 'normal' },
  ],
  display: 'swap',
  variable: '--font-sans',
})

export const metadata: Metadata = {
  title: 'ALPHI - Clinical Document Intelligence',
  description: 'Asistente documental clinico con respuestas grounded y citas exactas al documento fuente.',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <ClerkProvider>
      <html lang="es" className={satoshi.variable}>
        <body className="min-h-screen bg-alphi-slate text-alphi-navy antialiased font-sans">
          {children}
        </body>
      </html>
    </ClerkProvider>
  )
}
