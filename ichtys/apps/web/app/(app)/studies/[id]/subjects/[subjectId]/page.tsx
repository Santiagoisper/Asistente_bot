import { AccessError, validateSubjectAccess } from '@ichtys/auth'
import { DatosDelParticipante } from '../../../../../../components/subjects/datos-del-participante'
import { ConsultasDelParticipante } from '../../../../../../components/consulta/consultas-del-participante'
import { VisitasDelParticipante } from '../../../../../../components/visitas/visitas-del-participante'
import { PresencialidadDelParticipante } from '../../../../../../components/subjects/presencialidad-del-participante'
import SubjectEvolutionClient from '../../../../../../components/subjects/subject-evolution-client'
import { loadOrgTimeZone } from '../../../../../../lib/os/org-settings'

interface SubjectDetailPageProps {
  params: Promise<{ id: string; subjectId: string }>
}

export default async function SubjectDetailPage({ params }: SubjectDetailPageProps) {
  const { id: studyId, subjectId } = await params
  let orgId: string
  try {
    orgId = (await validateSubjectAccess(subjectId, studyId)).orgId
  } catch (err) {
    if (err instanceof AccessError && err.status === 404) {
      return <p className="text-sm text-alphi-danger">Sujeto no pertenece a este estudio.</p>
    }
    throw err
  }

  // La hora de cada evolución se muestra en la zona del centro. El navegador no la conoce: se la pasa esta página.
  const timeZone = await loadOrgTimeZone(orgId)
  return (
    <>
      <SubjectEvolutionClient studyId={studyId} subjectId={subjectId} timeZone={timeZone} />
      <DatosDelParticipante studyId={studyId} subjectId={subjectId} />
      <VisitasDelParticipante studyId={studyId} subjectId={subjectId} />
      <ConsultasDelParticipante studyId={studyId} subjectId={subjectId} timeZone={timeZone} />
      {/* Presencialidad (D26): evidencia de apoyo de la visita; se oculta sola si la
          instalación todavía no aplicó la tabla o no tiene cifrado configurado. */}
      <PresencialidadDelParticipante studyId={studyId} subjectId={subjectId} timeZone={timeZone} />
    </>
  )
}
