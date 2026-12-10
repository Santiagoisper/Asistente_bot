# Banco de modelos (Fase 2) — qué mide, qué no mide y cómo correrlo

Estado: **banco construido y probado; todavía no se corrió ningún modelo real.** Este documento no contiene resultados de modelos: se agregan en `docs/evals/results/` cuando Santiago apruebe las corridas (ver «Qué falta»).

## Para qué sirve
Decidir con números qué modelo puede quedar «in-house» (Fase 3) cuando la política `SENSITIVE_DATA_POLICY=self-hosted-only` esté encendida, y qué modelo de frontera sirve solo para datos no sensibles. Compara cualquier modelo que hable la forma de la API de chat de OpenAI (Ollama, llama.cpp, vLLM, SGLang o un servicio alquilado) por una dirección configurable.

## Qué mide (pista 1: respuesta con citas, uso `answer`)
- Mismos prompts de producción (`SYSTEM_PROMPT`, `buildContext`, `buildUserPrompt`) y mismo esquema de salida (`answerSchema`).
- **Contexto congelado**: los fragmentos se arman con el fragmentado del seed y una recuperación léxica determinista, sin base ni vectores. Cada corrida imprime un hash del contexto; si dos corridas no coinciden en el hash, no son comparables.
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
