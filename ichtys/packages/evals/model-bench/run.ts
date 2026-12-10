import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadCases, renderMarkdown, runBench, type BenchReport } from './bench'
import { makeOpenAiCompat } from './openai-compat'

/**
 * Uso (cada modelo es «etiqueta=dirección|modelo|VARIABLE_CON_LA_CLAVE», la clave se lee del entorno, nunca se escribe aquí):
 *   (opcional) --dataset <archivo.json> para usar otro conjunto de casos (p. ej. el ampliado)
 *   tsx run.ts --note "texto" --out ./resultados \
 *     --model "llama-8b=http://localhost:11434/v1|llama3.1:8b|" \
 *     --model "referencia=https://<servidor>/v1|<modelo>|CLAVE_REFERENCIA"
 * Solo documentos sintéticos (docs/evals/mock-metabolic-documents). Cualquier corrida que salga de esta
 * máquina es un gasto y requiere el «sí» de Santiago.
 */
function arg(name: string): string[] {
  const out: string[] = []
  const a = process.argv
  for (let i = 0; i < a.length; i++) if (a[i] === `--${name}` && a[i + 1]) out.push(a[i + 1] as string)
  return out
}

async function main(): Promise<void> {
  const specs = arg('model')
  if (specs.length === 0) throw new Error('falta al menos un --model "etiqueta=direccion|modelo|VARIABLE"')
  const reports: BenchReport[] = []
  const datasetPath = arg('dataset')[0]
  const cases = datasetPath ? loadCases(datasetPath) : undefined
  for (const spec of specs) {
    const eq = spec.indexOf('=')
    const [baseUrl, model, keyVar] = spec.slice(eq + 1).split('|')
    if (eq < 1 || !baseUrl || !model) throw new Error(`--model mal formado: ${spec.slice(0, 40)}`)
    const apiKey = keyVar ? process.env[keyVar] : undefined
    if (keyVar && !apiKey) throw new Error(`la variable ${keyVar} no está definida`)
    const label = spec.slice(0, eq)
    process.stderr.write(`corriendo ${label}…\n`)
    reports.push(await runBench({ label, cases, complete: makeOpenAiCompat({ baseUrl, model, apiKey }) }))
  }
  const out = arg('out')[0] ?? '.'
  mkdirSync(out, { recursive: true })
  const stamp = new Date().toISOString().slice(0, 10) + (datasetPath ? '-ampliado' : '')
  writeFileSync(join(out, `bench-${stamp}.json`), JSON.stringify(reports, null, 2))
  writeFileSync(join(out, `bench-${stamp}.md`), renderMarkdown(reports, arg('note')[0] ?? ''))
  process.stdout.write(renderMarkdown(reports, arg('note')[0] ?? '').split('\n## Respuestas')[0] + '\n')
}

main().catch((e) => {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`)
  process.exit(1)
})
