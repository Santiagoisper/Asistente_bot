import type { ReactNode } from 'react'
import { VOIDED_ORIGIN_UNKNOWN, voidedOriginLines, voidedOriginTitle, type VoidedOriginNotice } from '../../lib/subjects/voided-origin'

/**
 * El aviso de la ficha cuando el perfil incluye datos que entraron desde una evolución anulada
 * (D24, punto 2). No se puede cerrar: se va cuando esos datos ya no están en el perfil.
 * Alphi no los saca solo. `actions`: lo que la persona puede hacer con eso (revisar el perfil).
 */
export function VoidedOriginNoticeCard({ notice, checkFailed, actions }: { notice: VoidedOriginNotice | null; checkFailed: boolean; actions?: ReactNode }) {
  if (!notice) {
    return checkFailed ? <p className="mb-3 text-xs text-alphi-inkmuted">{VOIDED_ORIGIN_UNKNOWN}</p> : null
  }
  return (
    <div role="status" className="mb-3 rounded-lg border border-alphi-warning/40 bg-alphi-warningsoft px-4 py-3">
      <p className="text-sm font-semibold text-alphi-ink">{voidedOriginTitle(notice)}</p>
      <ul className="mt-2 space-y-1 text-xs text-alphi-ink">
        {voidedOriginLines(notice).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {actions}
    </div>
  )
}
