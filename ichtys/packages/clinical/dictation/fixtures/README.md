# Voces pisadas: ensayo sintético

Estos cuatro WAV de 16 kHz mono contienen solo el dictado inventado de
`apps/web/lib/dictation/__tests__/fixtures/dictado-sintetico.wav`. El script
`generate-local.py` inserta dos pausas artificiales de cinco segundos y
superpone en la primera una copia de otra frase del mismo archivo, desplazada
y con un tono 20 % más grave. La copia sirve como aproximación reproducible
de una segunda voz; **no son dos personas ni prueba separación de voces**.
`manifest.json` fija tiempos y niveles. Ningún audio real ni clave se guarda.

`generate-overlap.py` deja la receta alternativa para sintetizar dos voces
de ElevenLabs: `source ~/.elevenlabs.env` y luego ejecutar el script. La clave
local disponible el 11/12/2026 respondió HTTP 401; estos WAV se generaron con
la alternativa local aprobada por el Foreman. No se activó ElevenLabs en el
producto.

La medición se reproduce desde `ichtys/apps/web` con
`MEASURE_OVERLAP=1 pnpm exec vitest run lib/dictation/measure-overlap.test.ts
--poolOptions.threads.minThreads=1 --poolOptions.threads.maxThreads=1`.
Usa el mismo `@huggingface/transformers`, modelo, revisión y cuantización q8
del transcriptor del repositorio. En Node usa CPU; el navegador usa WASM o
WebGPU. Mide distancia de edición de palabras del borrador respecto del
borrador producido desde el texto inventado. `measurement.json` conserva
la transcripción, el borrador y las cifras de cada nivel.

La defensa **solo marca para revisión** tramos cuyo RMS cae más de 9 dB bajo
la mediana de los tramos de la misma toma. No borra texto clínico: un tramo
bajo puede ser la persona que dicta alejándose del micrófono. Cuando las
voces se pisan dentro del mismo tramo, el RMS conjunto no distingue quién
habló. Quedan pendientes pruebas con dos personas reales, distintos
micrófonos, distancias, ruido de sala y navegadores.

## Resultado del 11/12/2026

| Audio | Tramos | Errores / 79 palabras | Tasa de error | Tramos marcados |
| --- | ---: | ---: | ---: | ---: |
| Limpio | 3 | 31 | 39,2 % | 0 |
| Segunda voz −6 dB | 4 | 34 | 43,0 % | 0 |
| Segunda voz −12 dB | 4 | 34 | 43,0 % | 1 (−11,4 dB medidos) |
| Segunda voz −20 dB | 4 | 34 | 43,0 % | 1 (−18,2 dB medidos) |

El aumento frente al limpio fue de **3 errores de palabra** en los tres
niveles. El umbral de −9 dB se eligió porque en este fixture marca las dos
interrupciones separables de menor nivel (−12 y −20 dB) sin marcar el limpio
ni el de −6 dB. Es una calibración provisional con **un solo dictado
sintético**. La tasa de error del borrador no baja al marcar: la persona
debe escuchar el tramo y corregirlo. −6 dB, voces parejas y voces
simultáneas dentro de un mismo tramo siguen sin defensa por nivel.
