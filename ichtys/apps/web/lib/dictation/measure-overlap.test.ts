import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it } from 'vitest'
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

describe('medición de voces pisadas con Whisper real', () => {
  it.skipIf(process.env.MEASURE_OVERLAP !== '1')('mide borrador frente al texto inventado', async () => {
    const transcriber = await pipeline('automatic-speech-recognition', DICTATION_MODEL, {
      device: 'cpu', dtype: 'q8', revision: DICTATION_MODEL_REVISION,
    })
    const results = []
    for (const label of ['limpio', '-6', '-12', '-20']) {
      const samples = wav(resolve(fixtureDir, `dictado-${label === 'limpio' ? 'limpio' : 'pisado-' + label}.wav`))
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
      results.push({ level: label, segments: segments.length, weak, errors, referenceWords: words(reference).length, wer: Number((errors / words(reference).length).toFixed(3)), transcript, draft: draft.text })
    }
    writeFileSync(resolve(fixtureDir, 'measurement.json'), JSON.stringify({ model: DICTATION_MODEL, revision: DICTATION_MODEL_REVISION, device: 'cpu', results }, null, 2) + '\n')
    // El archivo JSON conserva las transcripciones y las métricas para comparar cada nivel.
  }, 900_000)
})
