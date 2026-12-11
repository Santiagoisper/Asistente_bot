import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server'

/**
 * Auth guard global (ARCHITECTURE.md → Middleware de auth).
 * Todo es privado salvo las rutas públicas de auth. La protección server-side
 * por org/study ocurre además en cada API route vía validateStudyAccess().
 */
const isPublicRoute = createRouteMatcher([
  '/',
  '/sign-in(.*)',
  '/sign-up(.*)',
  '/trust',
  '/pricing',
  '/terms',
  '/privacy',
  '/roi',
  // Cron jobs autentican con CRON_SECRET en el handler, no con Clerk.
  '/api/cron(.*)',
  // El enlace del teléfono por QR (D26, docs/decisions/telefono-como-microfono-y-consentimiento.md):
  // el paciente NO tiene cuenta; el token del QR es su única llave y lo autentica cada
  // handler (busca su hash con bloqueo de fila; ver lib/phone-links/service.ts).
  '/api/phone-links(.*)',
  // La pantalla del teléfono que abre el QR (ruta pública /m/[token]).
  '/m(.*)',
])

export default clerkMiddleware(async (auth, req) => {
  if (!isPublicRoute(req)) {
    await auth.protect()
  }
})

export const config = {
  matcher: [
    // Saltea archivos estáticos e internos de Next, corre en todo lo demás.
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    '/(api|trpc)(.*)',
  ],
}
