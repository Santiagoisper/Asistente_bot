/**
 * Mensajes de la pantalla del teléfono (/m/[token]). Sin jerga; español simple.
 * Los códigos vienen del servidor (CONTRATO ÚNICO, brief TELEFONO-QR-20261211).
 */

export const PHONE_SCREEN_MESSAGES = {
  offline: 'Sin conexión. Revisá los datos o el Wi‑Fi e intentá de nuevo.',
  micDenied: 'Sin permiso de micrófono. Activá el micrófono en la configuración del navegador.',
  micReady: 'Listo, ya podés mirar la computadora.',
  distance: 'Sostené el teléfono a unos 15 cm de la boca.',
  consentTitle: 'Constancia de lectura y conformidad',
  consentCheckbox: 'Leí y estoy de acuerdo',
  loading: 'Cargando…',
} as const

const BY_CODE: Record<string, string> = {
  link_expired: 'Este enlace venció. Pedile al equipo que genere uno nuevo.',
  link_revoked: 'Este enlace ya no sirve. Pedile al equipo que genere uno nuevo.',
  already_uploaded: 'Este enlace ya se usó.',
  link_not_found: 'Este enlace no es válido.',
  purpose_mismatch: 'Este enlace es para otra acción. Escaneá el código correcto.',
  consent_text_changed: 'El texto cambió. Pedile al equipo que genere un enlace nuevo.',
}

/**
 * Traduce un código `error` del JSON del servidor a texto para la persona.
 * `retryAfterSeconds` viene en el 429: si está, se muestra en lugar del «un minuto».
 */
export function phoneLinkScreenError(code: string | undefined | null, retryAfterSeconds?: number | null): string {
  if (code === 'rate_limited') {
    const seconds =
      typeof retryAfterSeconds === 'number' && Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 1
        ? Math.ceil(retryAfterSeconds)
        : null
    if (seconds !== null) {
      return `Demasiados intentos seguidos. Esperá ${seconds} segundo${seconds === 1 ? '' : 's'} y probá de nuevo.`
    }
    return 'Demasiados intentos seguidos. Esperá un minuto y probá de nuevo.'
  }
  if (!code) return 'No se pudo completar. Intentá de nuevo.'
  return BY_CODE[code] ?? 'No se pudo completar. Intentá de nuevo.'
}