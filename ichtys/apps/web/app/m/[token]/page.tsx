import { PhoneLinkScreen } from '../../../components/phone-link/phone-link-screen'
import { loadDictationGuide } from '../../../lib/phone-links/dictation-guide'

type PageProps = { params: Promise<{ token: string }> }

// El token es único por QR y la guía depende del sujeto: nada de esto se puede cachear.
export const dynamic = 'force-dynamic'

export default async function PhoneLinkPage({ params }: PageProps) {
  const { token } = await params
  // La guía se arma en el servidor (reusa el filtro de #315); si no se puede, la pantalla
  // avisa y el micrófono funciona igual: nunca bloquea el dictado.
  const guide = await loadDictationGuide(token)
  return <PhoneLinkScreen token={token} guide={guide} />
}
