import { formatDateTime } from '../os/date-time'
import type { VisitPackage } from './types'

/**
 * Texto plano del paquete de visita para el nivel A: copiar y pegar en la HCE
 * del centro (ADR §3). La cabecera de copia de trabajo va PRIMERO y sale del
 * propio paquete, no de una constante paralela: el JSON y el texto no pueden
 * desincronizarse.
 *
 * Faltantes (§2.4): `not_mentioned` se lee «[id: no mencionado]» y `unknown`
 * «[id: sin dato]». Jamás «No» ni «Negativo»: un hueco no es una negación
 * clínica. La presencialidad sin datos es «sin dato» con el lado que falta —
 * nunca «no presencial», que sería una conclusión que el dato no da.
 */

/** Una fecha de visita registrada: día, sin hora. */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

/** Qué toma falta, en lenguaje llano. */
const MISSING_SIDE_TEXT: Record<'consent' | 'recording' | 'both', string> = {
  consent: 'falta la toma al aceptar el consentimiento',
  recording: 'falta la toma al iniciar la grabación',
  both: 'faltan las dos tomas',
}

function presenceLine(presence: VisitPackage['presence']): string {
  // Sin distancia ni coordenadas en nivel A (§2.3): el estado, nada más.
  if (presence.presenceStatus === 'verified') return 'Presencialidad de la visita: verificada'
  // «far» es una alerta para que una persona mire, igual que en la ficha.
  if (presence.presenceStatus === 'far') return 'Presencialidad de la visita: a revisar'
  const side = presence.missingSide
  return `Presencialidad de la visita: sin dato (${side ? MISSING_SIDE_TEXT[side] : 'sin tomas registradas'})`
}

/** Hechos de la constancia, sin trazo ni texto completo (§2.3). */
function consentLine(consent: VisitPackage['consent'], timeZone: string): string {
  if (!consent.consentRecorded) return 'Constancia de conformidad del paciente: sin registro en Alphi'
  const parts = [`texto ${consent.consentTextVersion ?? 'versión desconocida'}`]
  if (consent.consentRecordedAt) parts.push(formatDateTime(consent.consentRecordedAt, timeZone))
  if (consent.consentTextSha256) parts.push(`huella ${consent.consentTextSha256.slice(0, 12)}…`)
  return `Constancia de conformidad del paciente: ${parts.join(' · ')}`
}

/**
 * Serializa el paquete a texto plano listo para pegar. La zona horaria es
 * obligatoria y la pasa quien llama (la del centro): las horas se muestran
 * con `formatDateTime`, nunca en la del servidor por defecto.
 */
export function renderVisitPackageText(pkg: VisitPackage, options: { timeZone: string }): string {
  const { timeZone } = options
  const lines: string[] = []

  lines.push(pkg.workCopyDisclaimer, '')

  lines.push(`Sujeto: ${pkg.subjectCode}`)
  if (pkg.visit.label) lines.push(`Visita: ${pkg.visit.label}`)
  // La visita registrada es un DÍA, no un instante: se muestra tal cual
  // («16/12/2026»), sin hora inventada y sin que la zona del centro la corra
  // al día anterior. Solo un instante completo cae en formatDateTime.
  if (pkg.visit.occurredOn) {
    lines.push(
      `Visita registrada: ${DATE_ONLY.test(pkg.visit.occurredOn) ? pkg.visit.occurredOn.split('-').reverse().join('/') : formatDateTime(pkg.visit.occurredOn, timeZone)}`,
    )
  }
  lines.push(`Registrada: ${formatDateTime(pkg.recordedAt, timeZone)}`)
  lines.push(`Autor: ${pkg.author}`)
  lines.push(`Versión del paquete: ${pkg.packageVersion}`)
  lines.push('')

  for (const section of pkg.sections) {
    if (section.valueStatus === 'stated') lines.push(`${section.title}: ${section.text ?? ''}`)
    else if (section.valueStatus === 'not_mentioned') lines.push(`[${section.id}: no mencionado]`)
    else lines.push(`[${section.id}: sin dato]`)
  }

  if (pkg.freeText !== null && pkg.freeText.length > 0) {
    lines.push('', 'Texto libre:', pkg.freeText)
  }

  if (pkg.flags.length > 0) {
    lines.push('', 'Avisos del dictado:')
    for (const flag of pkg.flags) lines.push(`- ${flag.label}`)
  }

  lines.push('', presenceLine(pkg.presence))
  lines.push(consentLine(pkg.consent, timeZone))
  lines.push(`Copia verificable: versión ${pkg.packageVersion} · contenido ${pkg.contentHash.slice(0, 12)}…`)

  return lines.join('\n')
}
