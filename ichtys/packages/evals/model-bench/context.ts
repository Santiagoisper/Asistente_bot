import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { RetrievedChunk } from '@ichtys/rag/retriever'

/**
 * Contexto CONGELADO para comparar modelos: cada modelo recibe exactamente los mismos fragmentos.
 * Sin base de datos, sin vectores y sin red: el fragmentado reproduce el del seed de mocks
 * (scripts/lib/seed-mock-chunks-lib.ts) y la recuperación es léxica y determinista.
 * Así el ranking mide el modelo, no la búsqueda.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url))

export const SYNTHETIC_MARKER = '[MOCK DOCUMENT - NO REAL STUDY DATA'

export const MOCK_DOCS_DIR = join(HERE, '..', '..', '..', 'docs', 'evals', 'mock-metabolic-documents')

const DOCS: Array<{ file: string; documentType: RetrievedChunk['documentType'] }> = [
  { file: 'MOCK-METABOLIC-T2D-Protocol.md', documentType: 'protocol' },
  { file: 'MOCK-METABOLIC-T2D-Investigator-Brochure.md', documentType: 'investigator_brochure' },
  { file: 'MOCK-METABOLIC-T2D-Lab-Manual.md', documentType: 'lab_manual' },
  { file: 'MOCK-METABOLIC-T2D-Pharmacy-Manual.md', documentType: 'pharmacy_manual' },
  { file: 'MOCK-METABOLIC-T2D-Study-Procedures-Manual.md', documentType: 'other' },
]

const MAX_CHARS = 1200

export function chunkMarkdown(text: string): Array<{ sectionTitle: string; content: string; page: number }> {
  const out: Array<{ sectionTitle: string; content: string; page: number }> = []
  let page = 1
  for (const section of text.split(/^##\s+/m)) {
    if (section.trim().length < 50) continue
    const lines = section.split('\n')
    const title = lines[0]?.trim() ?? 'Content'
    const body = lines.slice(1).join('\n').trim()
    if (body.length < 30) continue
    if (body.length <= MAX_CHARS) {
      out.push({ sectionTitle: title, content: `${title}\n\n${body}`, page })
    } else {
      let current = ''
      let idx = 0
      for (const word of body.split(/\s+/)) {
        if ((current + ' ' + word).length > MAX_CHARS && current.length > 0) {
          out.push({ sectionTitle: `${title} (${idx + 1})`, content: `${title}\n\n${current.trim()}`, page })
          idx++
          current = word
        } else {
          current = current ? `${current} ${word}` : word
        }
      }
      if (current.trim().length > 30) {
        out.push({ sectionTitle: `${title} (${idx + 1})`, content: `${title}\n\n${current.trim()}`, page })
      }
    }
    page++
  }
  return out
}

/** Carga los documentos de ejemplo. Rechaza cualquier archivo sin la marca de dato sintético. */
export function loadMockChunks(dir = MOCK_DOCS_DIR): RetrievedChunk[] {
  const chunks: RetrievedChunk[] = []
  for (const doc of DOCS) {
    const text = readFileSync(join(dir, doc.file), 'utf8')
    if (!text.includes(SYNTHETIC_MARKER)) {
      throw new Error(`${doc.file}: falta la marca de dato sintético; el banco no envía documentos sin ella a ningún modelo`)
    }
    chunkMarkdown(text).forEach((c, i) => {
      chunks.push({
        chunkId: `${doc.file}#${i}`,
        documentId: doc.file,
        documentVersionId: `${doc.file}@1`,
        documentType: doc.documentType,
        pageStart: c.page,
        pageEnd: c.page,
        sectionTitle: c.sectionTitle,
        content: c.content,
        similarityScore: 0,
      })
    })
  }
  return chunks
}

const STOPWORDS = new Set(
  'de la el los las un una y o en que es con para por del al se su sus a qué cuál cuáles cómo cuándo hay the of and to in is for on what which how when are be a an'.split(' '),
)

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9.]+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t))
}

/** Recuperación léxica determinista (puntaje por términos compartidos con peso inverso a la frecuencia). */
export function retrieveLexical(question: string, all: RetrievedChunk[], topK = 5): RetrievedChunk[] {
  const docTokens = all.map((c) => new Set(tokens(`${c.sectionTitle ?? ''} ${c.content}`)))
  const df = new Map<string, number>()
  for (const set of docTokens) for (const t of set) df.set(t, (df.get(t) ?? 0) + 1)
  const q = [...new Set(tokens(question))]
  const scored = all.map((chunk, i) => {
    let score = 0
    for (const t of q) if (docTokens[i]?.has(t)) score += Math.log(1 + all.length / (df.get(t) ?? 1))
    return { chunk, score }
  })
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.chunk.chunkId.localeCompare(b.chunk.chunkId))
    .slice(0, topK)
    .map((s) => ({ ...s.chunk, similarityScore: Number(s.score.toFixed(4)) }))
}

/**
 * Contexto congelado por caso: primero los fragmentos que contienen las palabras de evidencia esperadas
 * (hasta 3, por cantidad de coincidencias), luego relleno de la búsqueda léxica hasta `topK`.
 * Motivo: las preguntas están en español y los documentos en inglés; sin vectores multilingües la búsqueda
 * léxica no trae la evidencia y el banco mediría la búsqueda, no el modelo. Los casos «sin evidencia»
 * (sin palabras esperadas) usan solo la búsqueda léxica, como distracción realista.
 */
export function freezeContext(question: string, expectedKeywords: string[], all: RetrievedChunk[], topK = 5): RetrievedChunk[] {
  const hits = all
    .map((chunk) => ({ chunk, n: expectedKeywords.filter((k) => chunk.content.toLowerCase().includes(k.toLowerCase())).length }))
    .filter((h) => h.n > 0)
    .sort((a, b) => b.n - a.n || a.chunk.chunkId.localeCompare(b.chunk.chunkId))
    .slice(0, 3)
    .map((h) => ({ ...h.chunk, similarityScore: 1 }))
  const seen = new Set(hits.map((h) => h.chunkId))
  const filler = retrieveLexical(question, all, topK).filter((c) => !seen.has(c.chunkId))
  return [...hits, ...filler].slice(0, topK)
}

export function hashContexts(contexts: RetrievedChunk[][]): string {
  return createHash('sha256').update(JSON.stringify(contexts.map((c) => c.map((x) => x.chunkId)))).digest('hex').slice(0, 12)
}
