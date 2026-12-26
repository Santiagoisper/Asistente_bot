/**
 * Calibra el piso de similitud (EMBEDDING_MIN_SIMILARITY) para el modelo de
 * vectores en uso.
 *
 * Corre un juego de preguntas del protocolo y otro de preguntas fuera de tema
 * contra uno o más estudios, y compara la mejor similitud de cada pregunta. Si
 * las dos poblaciones se separan, propone un piso entre ellas; si se pisan,
 * lo dice y no propone nada. Solo lee: no escribe en la base ni imprime el
 * texto de los fragmentos, solo puntajes y páginas.
 *
 * Uso:
 *   npx tsx@4.19.2 scripts/calibrate-similarity.ts --org-id=<uuid> --study-id=<uuid> [--study-id=<uuid> ...] [--lang=es|en]
 *
 * Requiere DATABASE_URL y la configuración de embeddings de producción
 * (EMBEDDING_PROVIDER, SELF_HOSTED_EMBEDDING_*), igual que retrieval-smoke.ts.
 */
import { retrieveRelevantChunks } from '../packages/rag/retriever'

const QUESTIONS = {
  es: {
    onTopic: [
      '¿Cuáles son los criterios de inclusión?',
      '¿Cuáles son los criterios de exclusión?',
      '¿Cuál es la dosis del fármaco en estudio?',
      '¿Cómo se reportan los eventos adversos serios?',
      '¿Cuál es el cronograma de visitas?',
      '¿Cuál es el objetivo primario del estudio?',
      '¿Qué análisis de laboratorio se piden en la selección?',
      '¿Qué medicación concomitante está prohibida?',
      '¿Cuándo se discontinúa el tratamiento de un participante?',
      '¿Cuál es la ventana permitida para cada visita?',
    ],
    offTopic: [
      '¿Cuál es la mejor receta de empanadas?',
      '¿Quién ganó el último mundial de fútbol?',
      '¿Cómo cambio una rueda del auto?',
      '¿Qué tiempo va a hacer mañana en Buenos Aires?',
      '¿Cuánto cuesta un pasaje a Madrid?',
      '¿Cómo se juega al truco?',
      '¿Qué película me recomendás para el fin de semana?',
      '¿Cuál es la capital de Australia?',
      '¿Cómo hago para dormir mejor?',
      '¿Cómo se instala una impresora?',
    ],
  },
  en: {
    onTopic: [
      'What are the inclusion criteria?',
      'What are the exclusion criteria?',
      'What is the dose of the study drug?',
      'How are serious adverse events reported?',
      'What is the schedule of visits?',
      'What is the primary objective of the study?',
      'Which laboratory tests are required at screening?',
      'Which concomitant medications are prohibited?',
      'When is a participant discontinued from treatment?',
      'What is the allowed window for each visit?',
    ],
    offTopic: [
      'What is the best empanada recipe?',
      'Who won the last football world cup?',
      'How do I change a car tire?',
      'What will the weather be tomorrow in Buenos Aires?',
      'How much is a flight to Madrid?',
      'How do you play poker?',
      'Which movie do you recommend for the weekend?',
      'What is the capital of Australia?',
      'How can I sleep better?',
      'How do I install a printer?',
    ],
  },
} as const

function argValues(name: string): string[] {
  return process.argv.filter((a) => a.startsWith(`--${name}=`)).map((a) => a.slice(name.length + 3))
}

async function topScore(orgId: string, studyId: string, question: string): Promise<{ score: number; page: number | null }> {
  const chunks = await retrieveRelevantChunks({ orgId, studyId, queryText: question, topK: 3 })
  const top = chunks[0]
  return { score: top?.similarityScore ?? 0, page: top?.pageStart ?? null }
}

async function main(): Promise<void> {
  const orgId = argValues('org-id')[0] ?? process.env.ORG_ID
  const studyIds = argValues('study-id')
  const lang = (argValues('lang')[0] ?? 'es') as keyof typeof QUESTIONS
  if (!orgId || studyIds.length === 0) throw new Error('Faltan --org-id y al menos un --study-id.')
  if (!QUESTIONS[lang]) throw new Error('--lang debe ser es o en.')

  const on: number[] = []
  const off: number[] = []
  for (const studyId of studyIds) {
    console.log(`\nEstudio ${studyId}`)
    for (const q of QUESTIONS[lang].onTopic) {
      const r = await topScore(orgId, studyId, q)
      on.push(r.score)
      console.log(`  en tema    ${r.score.toFixed(3)}  p.${r.page ?? '-'}  ${q}`)
    }
    for (const q of QUESTIONS[lang].offTopic) {
      const r = await topScore(orgId, studyId, q)
      off.push(r.score)
      console.log(`  fuera tema ${r.score.toFixed(3)}  p.${r.page ?? '-'}  ${q}`)
    }
  }

  const minOn = Math.min(...on)
  const maxOff = Math.max(...off)
  console.log(`\nEn tema: mínimo ${minOn.toFixed(3)} · Fuera de tema: máximo ${maxOff.toFixed(3)}`)
  if (minOn > maxOff) {
    console.log(`Separan. Piso sugerido: ${((minOn + maxOff) / 2).toFixed(3)} (punto medio).`)
  } else {
    console.log('No separan: un piso fijo cortaría preguntas válidas o dejaría pasar fuera de tema. No se sugiere valor.')
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
