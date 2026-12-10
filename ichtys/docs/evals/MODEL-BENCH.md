# Banco de modelos (Fase 2) — qué mide, qué no mide y cómo correrlo

Estado: banco construido y probado, con una primera corrida real (10/12/2026) en `docs/evals/results/`.

## Primera corrida (solo documentos sintéticos)
| Modelo | Aciertos | JSON | «Sin evidencia» | Latencia media |
|---|---|---|---|---|
| claude-sonnet-4-6 (referencia, producción) | 12/12 | 100% | 100% | 4,5 s |
| gpt-oss-120b (abierto, vía Groq) | 11/12 | 100% | 100% | 1,0 s |

Lectura honesta: **el banco está saturado.** Con contexto con evidencia garantizada, el modelo de referencia saca 12/12; ya no hay margen para distinguir modelos buenos entre sí. Sirve para descartar modelos malos, no para elegir entre buenos. El único fallo de gpt-oss-120b (SM-007) es una respuesta parcial que declaró «sin evidencia» porque el extracto no trae el envío de la muestra: conducta prudente, no una alucinación. Para decidir hace falta ampliar los casos (la próxima etapa) y las pistas `spec` y `lab-read`.
`gpt-oss-20b` y `qwen3.8-27b` no se pudieron correr: están bloqueados por la organización de Groq.

Corrección que hubo que hacer: una primera corrida con búsqueda léxica pura dio 6/12 y 5/12, pero era la búsqueda la que fallaba (preguntas en español, documentos en inglés), no los modelos. Esos números se descartaron.

## Segunda corrida: 79 casos (solo documentos sintéticos)
Conjunto ampliado `mock-metabolic-eval-cases-extended.json`: los 12 casos originales (intactos) + 67 generados por claude-sonnet-4-6 sobre los mismos documentos (cada palabra de evidencia verificada literal en el documento; costo de generación ≈ US$0,23). Se excluyeron 5 preguntas «sin respuesta» defectuosas (SM-070, 072, 076, 077, 084): los documentos sí traen la respuesta total o parcial y los dos modelos contestaron con razón. Una muestra de respuestas esperadas se verificó a mano; **falta revisión humana completa de los casos generados.**

| Modelo | Aciertos | JSON | «Sin evidencia» bien | Palabras clave | Latencia media |
|---|---|---|---|---|---|
| claude-sonnet-4-6 (referencia) | 73/79 (92%) | 100% | 92% | 92% | 3,2 s |
| gpt-oss-120b (abierto, vía Groq) | 72/79 (91%) | 100% | 85% | 94% | 1,0 s |

Lectura: el modelo abierto queda a **un caso** del de referencia y es ~3 veces más rápido; la diferencia no es significativa con 79 casos. Ambos fallan casos distintos (no el mismo sesgo), y los fallos del abierto se reparten entre «contestó con seguridad algo que no está» (adversariales) y «dijo sin evidencia donde sí estaba». Límite: los casos los generó un modelo de la familia de la referencia, lo que puede favorecerla; y todo corre con contexto con evidencia garantizada, así que **no mide la búsqueda real**. Resultados completos en `docs/evals/results/bench-2026-12-10-ampliado.{json,md}`.

## Tercera corrida: modelos abiertos en GPU alquilada (RunPod L40 de 48 GB, vLLM, mismos 79 casos)
Solo documentos sintéticos. Cada modelo en su propia máquina, apagada al terminar (gasto total ≈ US$0,6 de los US$5 autorizados).

| Modelo | Aciertos | JSON estricto | Cumple esquema | «Sin evidencia» bien | Latencia media |
|---|---|---|---|---|---|
| claude-sonnet-4-6 (referencia) | 73/79 | 100% | 100% | 92% | 3,2 s |
| gpt-oss-120b (Groq) | 72/79 | 100% | 100% | 85% | 1,0 s |
| **gpt-oss-20b (alquilado)** | **73/79** | 99% | 99% | 92% | 2,0 s |
| Qwen3.8-27B FP8 (alquilado) | 66/79 | 0% | 90% | 85% | 16,8 s |

Lectura: **gpt-oss-20b, un modelo chico que cabe en una sola GPU, empata con la referencia** en este banco. Qwen3.8-27B queda atrás: 0% de JSON estricto (envuelve o antecede el JSON) y es ~8 veces más lento, así que no es candidato tal como está. Mismos límites que la segunda corrida (casos generados por un modelo de la familia de la referencia; evidencia garantizada, no mide la búsqueda real; faltan más casos y la revisión humana). Resultados en `docs/evals/results/runpod-*`.

## Cuarta medición: la búsqueda (qué tan seguido el contexto trae la evidencia)
Corre **en esta máquina, sin red hacia terceros** (modelos de vectores abiertos con `fastembed`, CPU). Mide, sobre los 66 casos con respuesta, cuántas veces los 5 fragmentos recuperados contienen las palabras de evidencia esperadas. Script: `packages/evals/model-bench/retrieval-eval.py` (usa `chunks.json` y `cases.json` exportados del banco).

| Método de búsqueda | Casos con ≥1 palabra de evidencia | Casos con todas | Cobertura media |
|---|---|---|---|
| Léxica (palabras exactas, la del banco) | 41/66 (62%) | 30/66 | 54% |
| Vectores abiertos `paraphrase-multilingual-mpnet-base-v2` | 56/66 (84%) | 41/66 | 74% |
| Vectores abiertos `multilingual-e5-large` | **63/66 (95%)** | **53/66** | **89%** |

Lectura: con preguntas en español y documentos en inglés, **la búsqueda léxica pierde la evidencia en 4 de cada 10 casos** (por eso las primeras corridas daban 5-6/12). Un modelo de vectores multilingüe abierto la recupera en 95%, sin enviar nada a OpenAI: es el candidato natural para la Fase 3 (vectores propios). Límites: 58 fragmentos (un corpus chico hace la búsqueda más fácil que uno real), «tiene la palabra» no equivale a «tiene la respuesta», y no se comparó con `text-embedding-3-small` de producción porque no hay clave de OpenAI en esta máquina ni se mandan datos a terceros.

## Quinta corrida: la cadena completa (búsqueda abierta + modelo que responde)
Búsqueda con vectores abiertos `multilingual-e5-large` (local, sin terceros) y los 5 mejores fragmentos por pregunta, **sin evidencia garantizada**: si la búsqueda falla, el modelo no tiene de dónde responder. Mismos 79 casos, solo documentos sintéticos. `gpt-oss-20b` en L40 alquilada (≈ US$0,3 esta vez; gasto total de RunPod ≈ US$0,9 de los US$5 autorizados). Fragmentos usados: `packages/evals/dataset/retrieved-e5-large.json`.

| Cadena | Aciertos | «Sin evidencia» bien | Palabras clave | Latencia media |
|---|---|---|---|---|
| e5-large + **gpt-oss-20b** (todo abierto) | **65/79** | 85% | 82% | 2,3 s |
| e5-large + claude-sonnet-4-6 (referencia) | 66/79 | 77% | 85% | 3,5 s |

Lectura: con búsqueda real el techo baja para todos (de 73 a 65-66 de 79) porque la búsqueda deja afuera la evidencia en unos casos (5% de los casos con respuesta no trae ni una palabra clave). **La cadena abierta completa queda a 1 caso de la referencia** y responde más rápido. Límites: corpus de 58 fragmentos, un solo modelo de vectores, casos generados por un modelo de la familia de la referencia, revisión humana pendiente.

## Para qué sirve
Decidir con números qué modelo puede quedar «in-house» (Fase 3) cuando la política `SENSITIVE_DATA_POLICY=self-hosted-only` esté encendida, y qué modelo de frontera sirve solo para datos no sensibles. Compara cualquier modelo que hable la forma de la API de chat de OpenAI (Ollama, llama.cpp, vLLM, SGLang o un servicio alquilado) por una dirección configurable.

## Qué mide (pista 1: respuesta con citas, uso `answer`)
- Mismos prompts de producción (`SYSTEM_PROMPT`, `buildContext`, `buildUserPrompt`) y mismo esquema de salida (`answerSchema`).
- **Contexto congelado**: los fragmentos se arman con el fragmentado del seed. Por caso: hasta 3 fragmentos con las palabras de evidencia esperadas (evidencia garantizada) más relleno de una búsqueda léxica determinista como distracción; los casos «sin evidencia» usan solo la búsqueda. Esto mide el modelo y no la búsqueda; la búsqueda real con vectores se mide aparte. Cada corrida imprime un hash del contexto; si dos corridas no coinciden en el hash, no son comparables.
- Los 12 casos de `packages/evals/dataset` (elegibilidad, calendario, farmacia, laboratorio, seguridad, procedimiento, 2 adversariales «sin evidencia»).
- Métricas por modelo: aciertos, JSON estricto (sin cercas ni charla), cumple esquema, «sin evidencia» bien decidido, palabras clave, latencia media y p95, tokens/segundo, errores de servidor.
- Se puntúa **lo que el modelo afirmó**: la red de seguridad de producción (degradar a «insuficiente» si las citas no existen) queda apagada en el banco, para que un modelo que contesta con seguridad citando fragmentos inexistentes falle.
- Un servidor caído cuenta como error, no como fallo del modelo.

## Lo que NO mide (no concluir de más)
1. **Solo 12 casos con puntaje por palabras clave.** Sirve para descartar modelos malos y detectar problemas de formato, no para ordenar dos modelos parecidos. Reportar como señal, no como veredicto; revisar a mano las respuestas caso por caso que deja el informe.
2. Con el contexto fijo, las métricas de documento y sección no discriminan entre modelos; no entran al ranking.
3. **Pistas pendientes, sin las cuales NO se puede decir «el modelo abierto sirve para Alphi»:** extracción de protocolo (`spec`, salida estructurada compleja, donde más fallan los modelos abiertos) y `lab-read` (necesita visión). Fase 2b.
4. Calidad en español de la respuesta: solo la proxy de palabras clave; revisión humana pendiente.
5. Los documentos son sintéticos (`docs/evals/mock-metabolic-documents`); `context.ts` se niega a enviar cualquier documento que no lleve la marca de dato sintético, y la prueba de arquitectura lo exige.

## Costo de una corrida
Una corrida de los 12 casos envía ≈ 47 700 caracteres ≈ **13 600 tokens de entrada** y genera como mucho unos pocos cientos de tokens por caso. Con datos sintéticos. Con un servicio por uso es centavos; con CPU propia el costo es tiempo: ver la propuesta en el PR.

## Cómo correrlo
```
pnpm --filter @ichtys/evals exec tsx model-bench/run.ts --out docs/evals/results \
  --model "etiqueta=http://localhost:8080/v1|nombre-del-modelo|" \
  --model "referencia=https://<servidor>/v1|<modelo>|VARIABLE_CON_LA_CLAVE"
```
La clave se lee de una variable de entorno, nunca se escribe en el comando ni en los archivos. **Toda corrida que salga de esta máquina es un gasto y necesita el «sí» de Santiago.**

## Línea base obligatoria
Antes de mirar cualquier modelo abierto hay que correr el modelo actual de producción por el mismo banco (con los mismos datos sintéticos). Sin esa referencia ningún número de un modelo abierto significa nada.
