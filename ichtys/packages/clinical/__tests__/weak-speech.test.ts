import { describe, expect, it } from 'vitest'
import { buildDictationDraft, findWeakSpeechSegments, type SpeechSegment } from '../dictation'

const RATE = 16_000
const segments: SpeechSegment[] = [
  { start: 0, end: RATE },
  { start: RATE, end: RATE * 2 },
  { start: RATE * 2, end: RATE * 3 },
]

function sample(levels: readonly number[]): Float32Array {
  const audio = new Float32Array(RATE * levels.length)
  levels.forEach((level, index) => audio.fill(level, index * RATE, (index + 1) * RATE))
  return audio
}

describe('L-003: aviso por voz débil', () => {
  it('marca la causa exacta y el tramo correcto a −20 dB', () => {
    const weak = findWeakSpeechSegments(sample([0.2, 0.02, 0.2]), segments, RATE)
    expect(weak).toEqual([{ startSec: 1, endSec: 2, relativeDb: -20 }])
    const draft = buildDictationDraft('Motivo de la visita. Control. Plan. Seguir igual.', weak)
    expect(draft.weakSegments).toEqual(weak)
    expect(draft.text).toContain('Seguir igual.')
  })

  it('marca una interrupción separable a −12 dB', () => {
    const weak = findWeakSpeechSegments(sample([0.2, 0.2 * 10 ** (-12 / 20), 0.2]), segments, RATE)
    expect(weak).toEqual([{ startSec: 1, endSec: 2, relativeDb: -12 }])
  })

  it('no acusa una variación de −6 dB ni descarta texto clínico', () => {
    const weak = findWeakSpeechSegments(sample([0.2, 0.1, 0.2]), segments, RATE)
    expect(weak).toEqual([])
    const draft = buildDictationDraft('Plan. Continuar tratamiento.', weak)
    expect(draft.text).toContain('Continuar tratamiento.')
  })

  it('un tramo único carece de mediana comparable y no inventa un aviso', () => {
    expect(findWeakSpeechSegments(sample([0.02]), [segments[0]!], RATE)).toEqual([])
  })
})
