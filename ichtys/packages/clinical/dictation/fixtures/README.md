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

## Resultado anterior: interrupción en una pausa artificial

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

## Corrección: voces realmente simultáneas (11/12/2026)

La tabla anterior **no medía voces simultáneas**: la segunda pista entraba en una
pausa artificial de la principal. Sus cifras no justifican el aviso para una
interrupción encima del dictado. `generate-superposed.py` usa el fixture
clínico inventado sin pausas añadidas. Reubica una frase del mismo archivo,
con tono 20 % más grave, sobre los segundos **5,0–7,5** del dictado activo.
En cada ventana de 100 ms del intervalo, el RMS de la principal es mayor
que 0,02. Los niveles de la segunda pista, medidos contra la principal en
**ese mismo intervalo**, son −6, −12 y −20,0 dB; se aplica la misma
atenuación global a los cuatro WAV para evitar clipping. La prueba de
integridad en `measure-superposed.test.ts` exige coincidencia temporal,
actividad de la principal, nivel y ausencia de cambios fuera del intervalo.

La medición real se reproduce desde `ichtys/` con
`MEASURE_SUPERPOSED=1 pnpm --filter @ichtys/web exec vitest run
lib/dictation/measure-superposed.test.ts --poolOptions.threads.minThreads=1
--poolOptions.threads.maxThreads=1`. Usa `onnx-community/whisper-small`,
revisión `36050c46d777d46dc4b5f43f6d90574fc38f8732`, q8 en CPU,
segmentación y armado del borrador del producto. La distancia de edición
entre palabras normalizadas del borrador y el borrador del texto inventado
es la columna «errores / 79». «Contra limpio» compara cada borrador con el
borrador obtenido del WAV limpio de **esta misma serie**.

| Audio | Errores / 79 | Cambio de errores frente a limpio | Palabras distintas contra borrador limpio | Tramos marcados por RMS |
| --- | ---: | ---: | ---: | ---: |
| Limpio | 21 (26,6 %) | 0 | 0 | 0 |
| Simultáneo −6 dB | 20 (25,3 %) | −1 | 4 | 0 |
| Simultáneo −12 dB | 21 (26,6 %) | 0 | 0 | 0 |
| Simultáneo −20 dB | 20 (25,3 %) | −1 | 4 | 0 |

`measurement-superposed.json` conserva las transcripciones y los borradores.
En los cuatro WAV, el solapamiento queda dentro de **un solo tramo** de voz.
El filtro actual exige al menos tres tramos para calcular la mediana y, aun
con más, el RMS de dos voces sumadas no identifica qué palabras dijo cada
persona. Por eso el aviso marca **0/3** interrupciones simultáneas y no
mejora aquí la transcripción. El cambio de −6 a −20 dB tampoco mostró una
mejora monótona en este único ejemplo: el error contra el texto inventado
fue 20, 21 y 20 palabras. No se puede afirmar una ganancia clínica por ese
cambio con estos datos.

Poner el micrófono del dictado cerca de quien dicta y lejos de quien
interrumpe mejora la relación física entre ambas voces **antes** de que se
mezclen en un solo canal; el aviso RMS no puede separarlas después. Este
ensayo simula relaciones de −6 a −20 dB, pero no ensaya distancias ni
micrófonos reales. Sigue pendiente comprobar con dos personas, diferentes
posiciones y micrófonos, que esa ventaja física reduzca errores clínicos.
La segunda pista aquí es una copia del mismo sintetizador, no otra persona;
no prueba separación de voces ni cubre voces de nivel parecido.
