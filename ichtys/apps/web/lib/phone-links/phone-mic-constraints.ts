/**
 * Restricciones del micrófono en el teléfono (D26). El autoGainControl va en false:
 * en consulta el paciente habla cerca y el AGC empeora las voces pisadas.
 */

export const PHONE_MIC_MEDIA_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: false,
}