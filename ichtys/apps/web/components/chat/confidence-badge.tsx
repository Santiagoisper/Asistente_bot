import React from 'react'
import type { AnswerConfidence } from './types'

const CONFIG: Record<AnswerConfidence, { label: string; badgeClass: string; dotClass: string }> = {
  high: {
    label: 'Confianza alta',
    badgeClass: 'border-alphi-accent/30 bg-alphi-accenttint text-alphi-accent',
    dotClass: 'bg-alphi-accent',
  },
  medium: {
    label: 'Confianza media',
    badgeClass: 'border-alphi-inkmuted/30 bg-alphi-band text-alphi-inkmuted',
    dotClass: 'bg-alphi-inkmuted',
  },
  low: {
    label: 'Confianza baja',
    badgeClass: 'border-alphi-warning/30 bg-alphi-warningsoft text-alphi-warning',
    dotClass: 'bg-alphi-warning',
  },
  insufficient_evidence: {
    label: 'Evidencia insuficiente',
    badgeClass: 'border-alphi-danger/30 bg-alphi-dangersoft text-alphi-danger',
    dotClass: 'bg-alphi-danger',
  },
}

export function ConfidenceBadge({ confidence }: { confidence: AnswerConfidence }) {
  const cfg = CONFIG[confidence]
  return (
    <span className={['inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium', cfg.badgeClass].join(' ')}>
      <span className={['h-1.5 w-1.5 rounded-full', cfg.dotClass].join(' ')} />
      {cfg.label}
    </span>
  )
}
