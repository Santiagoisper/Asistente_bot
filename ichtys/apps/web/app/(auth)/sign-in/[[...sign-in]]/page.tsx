import { SignIn } from '@clerk/nextjs'
import { AlphiLogo } from '../../../../components/ui/alphi-logo'
import { IchtysLogo } from '../../../../components/ui/ichtys-logo'

/**
 * F1 «Índigo de guardia»: solo la atmósfera — retícula de página al 8 % y
 * co-branding centrado. La card de Clerk queda intacta; su apariencia se
 * ajusta desde el dashboard de Clerk (fuera del alcance del repo).
 */
export default function SignInPage() {
  return (
    <main className="b-reticula-page flex min-h-screen flex-col items-center justify-center gap-8 p-4">
      <div className="flex items-center gap-3">
        <IchtysLogo height={26} showLink={false} />
        <span className="text-alphi-line" aria-hidden="true">
          ×
        </span>
        <AlphiLogo variant="full" height={28} theme="light" />
      </div>
      <SignIn fallbackRedirectUrl="/dashboard" signUpFallbackRedirectUrl="/dashboard" />
    </main>
  )
}
