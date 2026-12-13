import { createHash } from 'node:crypto'

/**
 * El texto que lee el paciente en su teléfono (propósito `consent`).
 *
 * QUÉ ES ESTE TEXTO HOY (D26, docs/decisions/telefono-como-microfono-y-consentimiento.md):
 * la constancia de lectura y conformidad de la PLATAFORMA, versión `v1`. No es el
 * consentimiento informado del estudio (ese documento vive hoy en el papel de cada
 * estudio; todavía no existe en la base) y no es una firma electrónica: la validez
 * legal del trazo la decide Calidad/Legales, y en pantalla se llama «constancia de
 * lectura y conformidad», nunca «firma» (regla R7 del marco normativo).
 *
 * CUÁNDO CAMBIA: cuando exista el documento por estudio, el único punto a tocar es
 * `resolveConsentText` — el resto (hash anclado al crear el enlace, texto servido por
 * versión, huella verificada al recibir la constancia) no cambia. Cambiar el texto
 * sin cambiar la versión rompe los enlaces vivos: la huella guardada deja de coincidir
 * y el envío se rechaza por `consent_text_changed`, a propósito.
 */

export interface ConsentText {
  version: string
  text: string
}

/** La versión que se ancla al crear enlaces nuevos. */
export const CURRENT_CONSENT_VERSION = 'v1'

const V1 = [
  'Constancia de lectura y conformidad',
  '',
  'Le mostraron el consentimiento informado de este estudio y usted dijo que lo leyó y que está de acuerdo.',
  '',
  'Al marcar «Estoy de acuerdo» y dibujar su trazo abajo, deja la constancia de esa lectura y de su conformidad. La constancia muestra qué versión del texto leyó y cuándo.',
  '',
  'Esta constancia es un registro interno de la consulta. No reemplaza el documento en papel del estudio cuando el estudio lo pida.',
  '',
  'Sus datos no salen de su teléfono en esta pantalla: lo que se envía es el trazo que dibuje, cifrado.',
].join('\n')

/** Todas las versiones que el servidor puede mostrar. Las viejas se conservan: un enlace vivo sigue mostrando la versión que se le ancló. */
const TEXTS: Record<string, string> = {
  v1: V1,
}

/** El texto de una versión, o `null` si el servidor ya no conoce esa versión. */
export function resolveConsentText(version: string | null | undefined): ConsentText | null {
  if (!version || !(version in TEXTS)) return null
  return { version, text: TEXTS[version]! }
}

/** SHA-256 del texto, en hex: la huella que se ancla al crear y se verifica al recibir. */
export function consentTextSha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** La constancia vigente con su huella, lista para anclar al crear el enlace. */
export function currentConsentText(): ConsentText & { textSha256: string } {
  const current = resolveConsentText(CURRENT_CONSENT_VERSION)
  if (!current) throw new Error(`consent_text_missing:${CURRENT_CONSENT_VERSION}`)
  return { ...current, textSha256: consentTextSha256(current.text) }
}
