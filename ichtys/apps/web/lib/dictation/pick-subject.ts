import { and, asc, db, eq, studies, subjects } from '@ichtys/db'
import { studyScopeFilter, type StudyScope } from '@ichtys/auth/study-scope'

/** Sujeto al que se puede dictar: solo códigos operacionales, nunca datos personales. */
export interface DictatableSubject {
  subjectId: string
  studyId: string
  subjectCode: string
  studyName: string
}

/**
 * Techo defensivo del buscador de /dictado. La página filtra en el navegador sobre lo que trajo;
 * si algún día hay más pacientes que esto, hace falta un endpoint con búsqueda en el servidor.
 */
export const DICTATABLE_SUBJECTS_LIMIT = 500

/**
 * Sujetos del alcance de quien mira (organización + estudio + protocolos activos), ordenados por
 * código. Regla del archivo (igual que inicio-data): toda consulta filtra por organización y
 * alcance; ese filtro lo vigila tests/leakage, y la ausencia de PII en claro, el diseño mismo:
 * solo subject_code y el nombre del protocolo salen de acá.
 */
export async function listDictatableSubjects(orgId: string, scope: StudyScope): Promise<DictatableSubject[]> {
  return db
    .select({ subjectId: subjects.id, studyId: subjects.studyId, subjectCode: subjects.subjectCode, studyName: studies.name })
    .from(subjects)
    .innerJoin(studies, eq(studies.id, subjects.studyId))
    .where(and(eq(subjects.organizationId, orgId), studyScopeFilter(scope, subjects.studyId), eq(studies.status, 'active')))
    .orderBy(asc(subjects.subjectCode))
    .limit(DICTATABLE_SUBJECTS_LIMIT)
}
