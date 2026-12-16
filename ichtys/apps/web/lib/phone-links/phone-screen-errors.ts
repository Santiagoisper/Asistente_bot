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
  // Texto del propósito ANTES de pedir el permiso (D26): qué se pide, para qué,
  // y que negarse no rompe nada — la ubicación es solo evidencia, nunca bloqueo.
  consentLocationPurpose:
    'Al tocar «Enviar constancia» te vamos a pedir la ubicación, una sola vez, para dejar constancia de que la lectura fue en persona. Si la rechazás o no hay señal, la constancia se guarda igual.',
  micLocationPurpose:
    'Al tocar «Grabar» te vamos a pedir la ubicación, una sola vez, para dejar constancia de que el dictado fue en persona. Si la rechazás o no hay señal, la grabación arranca igual.',
  loading: 'Cargando…',
} as const

const BY_CODE: Record<string, string> = {
  link_expired: 'Este enlace venció. Pedile al equipo que genere uno nuevo.',
  link_revoked: 'Este enlace ya no sirve. Pedile al equipo que genere uno nuevo.',
  already_uploaded: 'Este enlace ya se usó.',
  // Al ABRIR un enlace que ya recibió su envío el servidor responde 410 con este código (al querer enviar de nuevo, 409 already_uploaded).
  link_already_used: 'Este enlace ya se usó.',
  link_consumed: 'Este enlace ya se usó.',
  link_not_found: 'Este enlace no es válido.',
  purpose_mismatch: 'Este enlace es para otra acción. Escaneá el código correcto.',
  consent_text_changed: 'El texto cambió. Pedile al equipo que genere un enlace nuevo.',
  // 400 del servidor: el trazo no cumplió el formato. Dice qué hacer, no «intentá de nuevo» a secas.
  'Cuerpo inválido': 'El trazo no se pudo guardar. Tocá «Borrar» y dibujalo de nuevo, con pocas rayas.',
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