import { PhoneLinkScreen } from '../../../components/phone-link/phone-link-screen'

type PageProps = { params: Promise<{ token: string }> }

export default async function PhoneLinkPage({ params }: PageProps) {
  const { token } = await params
  return <PhoneLinkScreen token={token} />
}