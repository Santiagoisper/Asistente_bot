'use client'

import { useMemo } from 'react'
import QRCode from 'qrcode'

export interface PhoneQrCodeProps {
  /** URL local a codificar en el QR. Nunca sale hacia un servidor externo. */
  value: string
  /** Tamaño visual en píxeles. */
  size?: number
  label?: string
}

const QUIET_ZONE_MODULES = 2

/**
 * Dibuja un código QR como SVG inline usando exclusivamente cómputo local en el navegador.
 * No realiza pedidos de red ni usa `dangerouslySetInnerHTML`.
 */
export function PhoneQrCode({
  value,
  size = 180,
  label = 'Código QR para grabar desde el teléfono',
}: PhoneQrCodeProps) {
  const matrix = useMemo(() => {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' })
    const moduleCount = qr.modules.size
    const segments: string[] = []
    for (let row = 0; row < moduleCount; row += 1) {
      for (let col = 0; col < moduleCount; col += 1) {
        if (qr.modules.get(row, col)) {
          segments.push(`M${col + QUIET_ZONE_MODULES},${row + QUIET_ZONE_MODULES}h1v1h-1z`)
        }
      }
    }
    return {
      total: moduleCount + QUIET_ZONE_MODULES * 2,
      moduleCount,
      path: segments.join(''),
    }
  }, [value])

  return (
    <svg
      role="img"
      aria-label={label}
      data-qr-modules={matrix.moduleCount}
      viewBox={`0 0 ${matrix.total} ${matrix.total}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      className="rounded border border-alphi-border bg-white p-1"
    >
      <rect width={matrix.total} height={matrix.total} fill="#ffffff" />
      <path d={matrix.path} fill="#0f172a" />
    </svg>
  )
}
