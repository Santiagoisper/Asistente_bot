'use client'

import { formatCountdown } from './phone-mic-client'
import { PhoneQrCode } from './phone-qr-code'

export type PhoneMicPhase = 'creating' | 'waiting' | 'receiving' | 'ready' | 'expired' | 'revoked' | 'error'

export interface PhoneMicPanelProps {
  phase: PhoneMicPhase
  qrUrl: string | null
  remainingSec: number
  errorMessage: string | null
  onCancel: () => void
  onRetry: () => void
  onClose: () => void
}

const STATUS_LABEL: Record<PhoneMicPhase, string> = {
  creating: 'Preparando código QR…',
  waiting: 'Esperando el audio desde el teléfono',
  receiving: 'Recibiendo el audio…',
  ready: 'Listo — audio recibido del teléfono',
  expired: 'Enlace vencido',
  revoked: 'Enlace revocado',
  error: 'No se pudo usar el teléfono',
}

/**
 * Tarjeta del enlace por QR para usar el teléfono como micrófono desde el panel de dictado.
 */
export function PhoneMicPanel({
  phase,
  qrUrl,
  remainingSec,
  errorMessage,
  onCancel,
  onRetry,
  onClose,
}: PhoneMicPanelProps) {
  const isFailure = phase === 'expired' || phase === 'revoked' || phase === 'error'
  const showCountdown = phase === 'waiting' || phase === 'receiving'

  return (
    <div
      className="space-y-3 rounded-lg border border-alphi-border bg-white p-3 text-sm"
      role="region"
      aria-label="Dictado desde el teléfono"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold text-alphi-navy" role="status" data-phone-phase={phase}>
          Estado: {STATUS_LABEL[phase]}
        </p>
        {showCountdown ? (
          <span className="font-mono text-xs font-semibold tabular-nums text-alphi-muted" role="timer" aria-live="off">
            Vence en {formatCountdown(remainingSec)}
          </span>
        ) : null}
      </div>

      {phase === 'waiting' && qrUrl ? (
        <div className="flex flex-wrap items-center gap-4">
          <PhoneQrCode value={qrUrl} />
          <div className="min-w-0 flex-1 space-y-2">
            <p className="text-xs text-alphi-muted">
              Escaneá este código con la cámara de tu teléfono, grabá el dictado y envialo. El audio va a transcribirse
              en esta computadora.
            </p>
            <button type="button" onClick={onCancel} className="alphi-btn-secondary">
              Cancelar enlace
            </button>
          </div>
        </div>
      ) : null}

      {phase === 'creating' ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-alphi-muted">Generando un enlace seguro de un solo uso…</p>
          <button type="button" onClick={onClose} className="alphi-btn-secondary">
            Cancelar
          </button>
        </div>
      ) : null}

      {phase === 'receiving' ? (
        <p className="text-xs text-alphi-muted">Trayendo la grabación a esta computadora para transcribirla…</p>
      ) : null}

      {isFailure ? (
        <div className="space-y-2">
          <p className="text-sm font-medium text-alphi-rose" role="alert">
            {errorMessage ?? STATUS_LABEL[phase]}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onRetry} className="alphi-btn-secondary">
              Generar otro código
            </button>
            <button type="button" onClick={onClose} className="alphi-btn-secondary">
              Cerrar
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
