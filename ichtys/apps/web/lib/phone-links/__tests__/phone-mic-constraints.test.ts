import { describe, expect, it } from 'vitest'
import { PHONE_MIC_MEDIA_CONSTRAINTS } from '../phone-mic-constraints'

describe('PHONE_MIC_MEDIA_CONSTRAINTS (D26)', () => {
  it('echoCancellation y noiseSuppression en true; autoGainControl en false', () => {
    expect(PHONE_MIC_MEDIA_CONSTRAINTS.echoCancellation).toBe(true)
    expect(PHONE_MIC_MEDIA_CONSTRAINTS.noiseSuppression).toBe(true)
    expect(PHONE_MIC_MEDIA_CONSTRAINTS.autoGainControl).toBe(false)
  })
})

/**
 * Mutación L-003: poner autoGainControl en true. Este test debe fallar.
 */
