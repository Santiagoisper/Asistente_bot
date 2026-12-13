import { AccessError, validateSubjectAccess } from '@ichtys/auth'
import { notFound } from 'next/navigation'
import { ConsultaConectada } from '../../../../../../../../components/consulta/consulta-conectada'
import { parseRouteUuid } from '../../../../../../../../lib/api/route-uuid'

interface ConsultaPageProps {
  params: Promise<{ id: string; subjectId: string; consultaId: string }>
}

/** Revisión de una consulta asistida guardada (PROTOTIPO). El acceso se decide acá y se vuelve a decidir en cada ruta. */
export default async function ConsultaPage({ params }: ConsultaPageProps) {
  const { id: studyId, subjectId, consultaId: raw } = await params
  const consultaId = parseRouteUuid(raw)
  if (!consultaId) notFound()
  try {
    await validateSubjectAccess(subjectId, studyId, { require: 'clinical.author' })
  } catch (err) {
    if (err instanceof AccessError && (err.status === 404 || err.status === 403)) {
      return <p className="text-sm text-alphi-danger">No tiene acceso a esta consulta.</p>
    }
    throw err
  }
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-bold text-alphi-ink">Revisión de la consulta</h1>
      <ConsultaConectada studyId={studyId} subjectId={subjectId} consultaId={consultaId} />
    </div>
  )
}
