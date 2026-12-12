import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { pipeline } from '@huggingface/transformers'
import { buildDictationDraft, findWeakSpeechSegments, joinSegmentTexts, segmentSpeech } from '@ichtys/clinical'
import { DICTATION_MODEL, DICTATION_MODEL_REVISION } from './protocol'

const fixtureDir = resolve(import.meta.dirname, '../../../../packages/clinical/dictation/fixtures')
const originalText = readFileSync(resolve(import.meta.dirname, '__tests__/fixtures/dictado-sintetico.txt'), 'utf8')
const reference = buildDictationDraft(originalText).text
const words = (text: string): string[] => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z0-9]+/g) ?? []

function distance(a: string[], b: string[]): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + Number(a[i - 1] !== b[j - 1]))
    row = next
  }
  return row[b.length]!
}

function wav(path: string): Float32Array {
  const data = readFileSync(path)
  if (data.toString('ascii', 0, 4) !== 'RIFF' || data.readUInt16LE(22) !== 1 || data.readUInt32LE(24) !== 16000) throw new Error('WAV inesperado')
  const offset = data.indexOf(Buffer.from('data'))
  if (offset < 0) throw new Error('WAV sin muestras')
  const size = data.readUInt32LE(offset + 4)
  return Float32Array.from({ length: size / 2 }, (_, i) => data.readInt16LE(offset + 8 + i * 2) / 32768)
}

describe('medición de voces realmente superpuestas con Whisper real', () => {
  it('cada interrupción ocupa el mismo intervalo con voz principal activa y el nivel pedido', () => {
    const clean = wav(resolve(fixtureDir, 'dictado-superpuesto-limpio.wav'))
    const start = 5 * 16000
    const end = Math.round(7.5 * 16000)
    const rms = (samples: Float32Array): number =>
      Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length)
    const primary = clean.slice(start, end)
    const maxDifference = (mixed: Float32Array, from: number, to: number): number => {
      let max = 0
      for (let index = from; index < to; index += 1) max = Math.max(max, Math.abs(mixed[index]! - clean[index]!))
      return max
    }
    expect(primary.length).toBe(2.5 * 16000)
    for (let offset = 0; offset < primary.length; offset += 1600) {
      expect(rms(primary.slice(offset, offset + 1600))).toBeGreaterThan(0.02)
    }
    for (const db of [-6, -12, -20]) {
      const mixed = wav(resolve(fixtureDir, `dictado-superpuesto-${db}.wav`))
      expect(mixed.length).toBe(clean.length)
      expect(maxDifference(mixed, 0, start)).toBe(0)
      expect(maxDifference(mixed, end, clean.length)).toBe(0)
      const interruption = mixed.slice(start, end).map((sample, index) => sample - primary[index]!)
      const measuredDb = 20 * Math.log10(rms(interruption) / rms(primary))
      expect(measuredDb).toBeCloseTo(db, 1)
    }
  })
  it.skipIf(process.env.MEASURE_SUPERPOSED !== '1')('mide borrador frente al texto inventado', async () => {
    const transcriber = await pipeline('automatic-speech-recognition', DICTATION_MODEL, {
      device: 'cpu', dtype: 'q8', revision: DICTATION_MODEL_REVISION,
    })
    const results: Array<{ level: string; segments: number; overlapSegments: number; weak: ReturnType<typeof findWeakSpeechSegments>; errors: number; referenceWords: number; wer: number; transcript: string; draft: string; errorsAgainstCleanDraft?: number; deltaErrors?: number }> = []
    for (const label of ['limpio', '-6', '-12', '-20']) {
      const samples = wav(resolve(fixtureDir, `dictado-superpuesto-${label}.wav`))
      const segments = segmentSpeech(samples, 16000)
      const weak = findWeakSpeechSegments(samples, segments, 16000)
      const texts = []
      for (const segment of segments) {
        const result = await transcriber(samples.slice(segment.start, segment.end), { language: 'spanish', task: 'transcribe' })
        texts.push(Array.isArray(result) ? result.map((part) => part.text).join(' ') : result.text)
      }
      const transcript = joinSegmentTexts(texts)
      const draft = buildDictationDraft(transcript)
      const errors = distance(words(reference), words(draft.text))
      const overlapSegments = segments.filter((segment) => segment.start < 7.5 * 16000 && segment.end > 5 * 16000).length
      results.push({ level: label, segments: segments.length, overlapSegments, weak, errors, referenceWords: words(reference).length, wer: Number((errors / words(reference).length).toFixed(3)), transcript, draft: draft.text })
    }
    const clean = results[0]!
    for (const result of results) {
      result.errorsAgainstCleanDraft = distance(words(clean.draft), words(result.draft))
      result.deltaErrors = result.errors - clean.errors
    }
    writeFileSync(resolve(fixtureDir, 'measurement-superposed.json'), JSON.stringify({ model: DICTATION_MODEL, revision: DICTATION_MODEL_REVISION, device: 'cpu', comparison: 'Word-level Levenshtein distance of built clinical drafts to invented reference and clean output', results }, null, 2) + '\n')
    // El archivo JSON conserva las transcripciones y las métricas para comparar cada nivel.
  }, 900_000)
})
