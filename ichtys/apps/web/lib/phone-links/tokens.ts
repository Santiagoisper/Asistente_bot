import { createHash, randomBytes } from 'node:crypto'

/**
 * El token del enlace por QR: la única llave del teléfono
 * (docs/decisions/telefono-como-microfono-y-consentimiento.md, D26).
 *
 * - 32 bytes aleatorios, en base64url: 43 caracteres sin signos de puntuación
 *   que rompan una URL ni confundan a un lector de QR.
 * - En la base vive SOLO su hash SHA-256 en hex: quien lea la base no puede
 *   abrir ningún enlace. El token en claro viaja una vez, en la respuesta de
 *   quien crea el enlace, y después solo existe en el teléfono.
 * - La huella también sirve de eje para el límite de tasa por token: contar
 *   pedidos por hash no revela el token en los registros.
 */

/** Bytes de entropía del token: 256 bits, como una clave de API. */
const TOKEN_BYTES = 32
/** 32 bytes en base64url son siempre 43 caracteres. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/

/** Un token nuevo, en claro. Que no se guarde: que se entregue y se hashee. */
export function generatePhoneLinkToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url')
}

/** SHA-256 del token, en hex (64 caracteres): lo único que se guarda en la base. */
export function hashPhoneLinkToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

/**
 * El token tal como llega en una ruta, o `null` si no tiene la forma de uno.
 * Sin esto, un token arbitrario de 10 MB llegaría hasta el hash: acá se corta
 * antes de tocar nada.
 */
export function parsePhoneLinkToken(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string' || !TOKEN_PATTERN.test(raw)) return null
  return raw
}
