import { describe, expect, it } from 'vitest'
import { filterByThreshold, MIN_SIMILARITY_THRESHOLD, similarityFloorFromEnv } from '../guardrails'
import type { RetrievedChunk } from '../retriever'

function chunk(similarityScore: number): RetrievedChunk {
  return {
    chunkId: crypto.randomUUID(),
    documentId: crypto.randomUUID(),
    documentVersionId: crypto.randomUUID(),
    documentType: 'protocol',
    pageStart: 1,
    pageEnd: 1,
    sectionTitle: null,
    content: 'x',
    similarityScore,
  }
}

describe('similarityFloorFromEnv', () => {
  it('is 0 when the variable is missing, empty or invalid', () => {
    expect(similarityFloorFromEnv({})).toBe(0)
    expect(similarityFloorFromEnv({ EMBEDDING_MIN_SIMILARITY: '' })).toBe(0)
    expect(similarityFloorFromEnv({ EMBEDDING_MIN_SIMILARITY: 'abc' })).toBe(0)
    expect(similarityFloorFromEnv({ EMBEDDING_MIN_SIMILARITY: '-0.1' })).toBe(0)
    expect(similarityFloorFromEnv({ EMBEDDING_MIN_SIMILARITY: '1.5' })).toBe(0)
  })

  it('reads a value between 0 and 1', () => {
    expect(similarityFloorFromEnv({ EMBEDDING_MIN_SIMILARITY: ' 0.8 ' })).toBe(0.8)
  })
})

describe('filterByThreshold with a floor', () => {
  const rows = [chunk(0.84), chunk(0.8), chunk(0.79)]

  it('without a floor keeps the old behavior', () => {
    expect(filterByThreshold(rows, MIN_SIMILARITY_THRESHOLD, 0)).toHaveLength(3)
  })

  it('the floor wins over a lower org threshold (e.g. 0.15 saved for the old model)', () => {
    expect(filterByThreshold(rows, 0.15, 0.8).map((c) => c.similarityScore)).toEqual([0.84, 0.8])
  })

  it('a higher org threshold wins over the floor', () => {
    expect(filterByThreshold(rows, 0.82, 0.8).map((c) => c.similarityScore)).toEqual([0.84])
  })
})
