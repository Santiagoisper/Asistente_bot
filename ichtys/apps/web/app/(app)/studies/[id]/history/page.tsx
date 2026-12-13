import Link from 'next/link'
import { auth } from '@clerk/nextjs/server'
import { db, eq, organizations } from '@ichtys/db'
import { siteTimeZone } from '../../../../../lib/agenda/agenda-time'
import { formatDateTime } from '../../../../../lib/os/date-time'
import { loadOrgTimeZone } from '../../../../../lib/os/org-settings'
import { readConversationTitle } from '../../../../../lib/chat/persistence'

interface HistoryPageProps {
  params: Promise<{ id: string }>
}

export default async function StudyHistoryPage({ params }: HistoryPageProps) {
  const { id: studyId } = await params
  const { orgId: clerkOrgId, userId } = await auth()

  let items: Array<{
    id: string
    title: string | null
    updatedAt: Date
    createdAt: Date
  }> = []

  // Sin organización no hay conversaciones que mostrar; con organización, la hora es la del centro.
  let timeZone = siteTimeZone()

  if (clerkOrgId && userId) {
    const org = await db.query.organizations.findFirst({
      where: eq(organizations.clerkOrgId, clerkOrgId),
    })
    if (org) {
      timeZone = await loadOrgTimeZone(org.id)
      const rows = await db.query.conversations.findMany({
        where: (c, { and, eq }) => and(
          eq(c.organizationId, org.id),
          eq(c.studyId, studyId),
          eq(c.userId, userId),
        ),
        orderBy: (c, { desc }) => [desc(c.updatedAt)],
      })
      // El título va cifrado desde el PR-B del chat cifrado; lo heredado en
      // claro se sigue leyendo hasta el sellado (readConversationTitle).
      items = rows.map((row) => ({ id: row.id, title: readConversationTitle(row), updatedAt: row.updatedAt, createdAt: row.createdAt }))
    }
  }

  return (
    <section className="mx-auto max-w-3xl space-y-4">
      <h1 className="text-xl font-semibold text-alphi-ink">Historial de conversaciones</h1>
      {items.length === 0 ? (
        <div className="rounded-md border border-dashed border-alphi-line p-4 text-sm text-alphi-inkmuted">
          No hay conversaciones previas para este estudio.
        </div>
      ) : (
        <ul className="divide-y divide-alphi-line rounded-md border border-alphi-line bg-alphi-surface">
          {items.map((conversation) => (
            <li key={conversation.id}>
              <Link
                href={`/studies/${studyId}/chat?conversationId=${conversation.id}`}
                className="flex items-center justify-between px-4 py-3 hover:bg-alphi-band"
              >
                <div>
                  <p className="text-sm font-medium text-alphi-ink">
                    {conversation.title ?? 'Conversación sin título'}
                  </p>
                  <p className="text-xs text-alphi-inkmuted">
                    Actualizada: {formatDateTime(conversation.updatedAt, timeZone)}
                  </p>
                </div>
                <span className="text-xs text-alphi-inkmuted">{conversation.id.slice(0, 8)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
