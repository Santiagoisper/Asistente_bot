import { handleApiError, validateSubjectAccess } from '@ichtys/auth'
import { PhiCryptoError } from '@ichtys/crypto'
import { clinicalRateLimit } from '../../../../../../../lib/security/clinical-rate-limit'
import { writeAuditLog } from '../../../../../../../lib/chat/persistence'
import { decryptClinicalContent, PhiConfigError } from '../../../../../../../lib/subjects/phi-fields'
import { listSubjectEvolutions, type SubjectEvolution } from '../../../../../../../lib/subjects/evolution-reader'
import { listSubjectConsents } from '../../../../../../../lib/phone-links/store'
import { isLocationEvidenceTableMissing } from '../../../../../../../lib/phone-links/location-evidence'
import { presenceViewForSubject, type PresenceView } from '../../../../../../../lib/phone-links/presence-view'
import { listSubjectVisits } from '../../../../../../../lib/visitas/visit-store'
import { loadOrgTimeZone } from '../../../../../../../lib/os/org-settings'
import { buildVisitPackage, type VisitPackageInput } from '../../../../../../../lib/visit-package/build-visit-package'
import { renderVisitPackageText } from '../../../../../../../lib/visit-package/render-visit-package-text'

export const runtime = 'nodejs'

type Params = { params: Promise<{ id: string; subjectId: string }> }

const ENDPOINT = '/api/studies/[id]/subjects/[subjectId]/visit-package'

/**
 * Sin persistencia de versiones todavía (ADR §4): todo paquete de nivel A nace
 * como versión 1. Cuando se decida guardar el historial de copias, este número
 * pasa a leerse de ahí — es el punto abierto anotado en el PR.
 */
const LEVEL_A_PACKAGE_VERSION = 1

/**
 * GET — el texto del paquete de visita para copiar a la HCE del centro (ADR
 * paquete-de-visita-salida-hce.md, nivel A). La historia clínica del centro es
 * SIEMPRE la fuente: esto es una copia de trabajo, y el texto lo dice en su
 * cabecera.
 *
 * El paquete se arma ACÁ, en el servidor: el cliente solo recibe `{ text }` ya
 * renderizado y lo pasa al portapapeles. Nada de audio, coordenadas, metros,
 * nombre, DNI ni el texto o la rúbrica del consentimiento cruza: del
 * consentimiento viajan versión, hora y huella; de la presencialidad, el
 * veredicto y, si falta, qué lado falta.
 *
 * Se arma con la evolución vigente MÁS RECIENTE que se pueda descifrar, con el
 * MISMO criterio de su par readStoredProfile (lección del #323): una fila cuyo
 * contenido no tiene el formato del cifrado (invalid_payload) cuenta como si no
 * estuviera — se prueba con la siguiente —, mientras que un descifrado que
 * falla por el entorno (decryption_failed, clave equivocada) se registra y sale
 * como 503, sin disfrazarlo de fila rota.
 *
 * Mismos permisos que la ficha: quien no puede leer al sujeto no arma su
 * paquete. La copia queda registrada (R3) sin contenido clínico.
 */
export async function GET(_req: Request, { params }: Params): Promise<Response> {
  const { id: routeStudyId, subjectId } = await params
  try {
    const access = await validateSubjectAccess(subjectId, routeStudyId)
    const limited = await clinicalRateLimit('record_read', { orgId: access.orgId, userId: access.userId, studyId: access.study.id, endpoint: ENDPOINT })
    if (limited) return limited

    const { orgId, userId, study, subject } = access
    const scope = { orgId, studyId: study.id, subjectId: subject.id }

    // La evolución vigente más reciente que se deje leer. Ya viene de la más
    // nueva a la más vieja; las filas ilegibles por formato cuentan como si no
    // estuvieran (la ficha sigue, el paquete no se rompe).
    const rows = await listSubjectEvolutions(scope, 'current')
    let evolution: SubjectEvolution | null = null
    let evolutionText: string | null = null
    for (const row of rows) {
      try {
        evolutionText = decryptClinicalContent(row.contentEncrypted)
        evolution = row
        break
      } catch (err) {
        if (err instanceof PhiCryptoError && err.code === 'invalid_payload') {
          // Registro operativo con ids y motivo — jamás el texto descifrado.
          console.error('[visit-package] evolution_row_unreadable', {
            code: 'invalid_payload',
            orgId,
            studyId: study.id,
            subjectId: subject.id,
            evolutionId: row.id,
          })
          continue
        }
        if (err instanceof PhiCryptoError && err.code === 'decryption_failed') {
          console.error('[visit-package] evolution_undecryptable', {
            code: 'phi_decryption_failed',
            orgId,
            studyId: study.id,
            subjectId: subject.id,
            evolutionId: row.id,
          })
          throw new PhiConfigError('La evolución guardada no descifra con la clave de este entorno')
        }
        throw err
      }
    }
    if (evolution === null || evolutionText === null) {
      return Response.json({ error: 'no_saved_evolution' }, { status: 404 })
    }

    // Del consentimiento, la constancia más reciente — solo sus hechos. La fila
    // trae el texto y la rúbrica cifrados y NO se descifran acá: el paquete no
    // los necesita, y lo que no se lee no puede fugarse.
    const consents = await listSubjectConsents(scope)
    const latestConsent = consents[0] ?? null
    const consent: VisitPackageInput['consent'] = latestConsent
      ? {
          consentRecorded: true,
          consentTextVersion: latestConsent.consentTextVersion,
          consentRecordedAt: latestConsent.recordedAt.toISOString(),
          consentTextSha256: latestConsent.consentTextSha256,
        }
      : { consentRecorded: false, consentTextVersion: null, consentRecordedAt: null, consentTextSha256: null }

    // La presencialidad como hecho: veredicto y, si falta, qué lado. El lector
    // ya descarta las coordenadas y degrada las filas ilegibles; si la tabla de
    // evidencia todavía no existe en esta instalación, el paquete sigue sin
    // ese dato (no depende de él) y queda el registro operativo.
    let presence: VisitPackageInput['presence'] = { presenceStatus: 'no_data', missingSide: null }
    try {
      const view: PresenceView = await presenceViewForSubject(scope)
      presence = {
        presenceStatus: view.verdict === 'review' ? 'far' : view.verdict,
        missingSide: view.missing,
      }
    } catch (err) {
      if (!isLocationEvidenceTableMissing(err)) throw err
      console.error('[visit-package] presence_unavailable', {
        code: 'location_evidence_not_ready',
        orgId,
        studyId: study.id,
        subjectId: subject.id,
      })
    }

    // La fecha de la visita registrada más reciente, si hay registro. Solo
    // occurredOn; si la razón de una anulación no descifra, este dato accesorio
    // degrada a «sin dato» en vez de romper el paquete (mismo criterio que
    // arriba: lo de la fila degrada, lo del entorno no se disfraza).
    let occurredOn: string | null = null
    try {
      const visits = await listSubjectVisits(scope)
      const latest = visits[visits.length - 1] ?? null
      occurredOn = latest?.occurredOn ?? null
    } catch (err) {
      if (!(err instanceof PhiCryptoError && err.code === 'invalid_payload')) throw err
      console.error('[visit-package] visit_date_unreadable', {
        code: 'invalid_payload',
        orgId,
        studyId: study.id,
        subjectId: subject.id,
      })
    }

    const timeZone = await loadOrgTimeZone(orgId)
    const pkg = buildVisitPackage({
      organizationId: orgId,
      studyId: study.id,
      subjectCode: subject.subjectCode,
      visit: { label: evolution.visitLabel, occurredOn },
      recordedAt: evolution.createdAt,
      author: evolution.authorUserId,
      packageVersion: LEVEL_A_PACKAGE_VERSION,
      evolutionText,
      flags: evolution.dictationTakes !== null && evolution.dictationTakes > 1
        ? [{ id: 'dictation_takes', label: `Dictado en ${evolution.dictationTakes} tomas` }]
        : [],
      consent,
      presence,
      generatedAt: new Date(),
      generatedBy: userId,
    })
    const text = renderVisitPackageText(pkg, { timeZone })

    // Quién copió qué (R3). Sin contenido clínico: ids, veredictos y versión.
    await writeAuditLog({
      action: 'visit_package.copy',
      orgId,
      studyId: study.id,
      userId,
      resourceType: 'subject',
      resourceId: subject.id,
      metadata: {
        subjectId: subject.id,
        evolutionId: evolution.id,
        presenceStatus: presence.presenceStatus,
        consentRecorded: consent.consentRecorded,
        packageVersion: pkg.packageVersion,
      },
    })

    return Response.json({ text }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    if (err instanceof PhiConfigError) {
      return Response.json({ error: 'phi_encryption_not_configured' }, { status: 503 })
    }
    return handleApiError(err)
  }
}
