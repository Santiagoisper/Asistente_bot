import { describe, expect, it } from 'vitest'
import {
  groupByDocumentVersion,
  parseReEmbedArgs,
  summarizeReEmbed,
  type ReEmbedChunkRow,
} from '../re-embed-plan'

const row = (id: string, version: string, study = 's1', content = 'texto'): ReEmbedChunkRow => ({
  id,
  content,
  organizationId: 'o1',
  studyId: study,
  documentId: `d-${version}`,
  documentVersionId: version,
})

describe('re-embed-plan', () => {
  it('agrupa por versión de documento y conserva el orden', () => {
    const units = groupByDocumentVersion([row('a', 'v1'), row('b', 'v2'), row('c', 'v1')])
    expect(units.map((u) => u.documentVersionId)).toEqual(['v1', 'v2'])
    expect(units[0]!.chunkIds).toEqual(['a', 'c'])
    expect(units[1]!.chunkIds).toEqual(['b'])
  })

  it('resume en números: documentos, estudios, fragmentos y caracteres', () => {
    const units = groupByDocumentVersion([
      row('a', 'v1', 's1', 'abc'),
      row('b', 'v2', 's2', 'de'),
      row('c', 'v1', 's1', 'f'),
    ])
    expect(summarizeReEmbed(units)).toEqual({ documents: 2, studies: 2, chunks: 3, characters: 6 })
    expect(Object.keys(summarizeReEmbed(units))).not.toContain('contents')
  })

  it('acepta un estudio, --all y --dry-run', () => {
    expect(parseReEmbedArgs(['abc'])).toEqual({ studyId: 'abc', all: false, dryRun: false })
    expect(parseReEmbedArgs(['--all', '--dry-run'])).toEqual({ studyId: null, all: true, dryRun: true })
  })

  it('rechaza cada combinación inválida por su causa', () => {
    expect(() => parseReEmbedArgs([])).toThrow('Falta STUDY_ID o --all')
    expect(() => parseReEmbedArgs(['--all', 'abc'])).toThrow('--all o un STUDY_ID')
    expect(() => parseReEmbedArgs(['a', 'b'])).toThrow('un solo STUDY_ID')
    expect(() => parseReEmbedArgs(['--rapido'])).toThrow('Opción desconocida: --rapido')
  })
})
