# Datos del paciente para filtrar procedimientos de una visita — plan de la parte B del paso 2 de Visitas

Estado: PROPUESTA del 14/12/2026 bajo el mando de Santiago. Nada de esto está construido. Es solo este documento: sin código y sin migración.

## Para qué sirve
Hoy la ficha de una visita muestra **todos** los procedimientos del cronograma (SoA), aunque algunos solo valgan para cierto sexo, edad o rama del
estudio. La pantalla lo avisa y no esconde nada (`lib/visitas/visit-sheet.ts`). Con #304 una persona puede escribir y aprobar una condición por
procedimiento, pero es **texto**: se muestra, no se evalúa. La parte B es que Alphi use esas condiciones para decir «a este paciente le corresponde
o no le corresponde», con los datos del paciente. Alphi orienta y deja constancia; no decide nada clínico.

## Qué ya existe y qué falta
| Dato | Hoy | Detalle |
|---|---|---|
| Sujeto | Existe, pseudonimizado | `subjects`: solo código (ej. GZBO-001), estudio y estado. Sin datos personales. |
| Edad | Existe a medias | Solo como `demographics.ageYears` **dentro** de `profile_encrypted` (cifrado). La saca un modelo de lenguaje al leer una evolución; no la carga ni la valida nadie. Es una edad «a la fecha del dictado», no una fecha de nacimiento. |
| Sexo | **No existe** | Ninguna columna ni campo. |
| Rama / cohorte | **No existe** | El protocolo define ramas, pero Alphi no las guarda ni sabe a cuál pertenece cada sujeto. |
| Condición por procedimiento | Existe como texto | `procedureConditions` = lista de «procedimiento = condición» (hasta 300 caracteres), escrita y aprobada por una persona. |

## 1. Qué datos hacen falta (lo mínimo)
- **Sexo** (lista cerrada: femenino, masculino, otro, sin dato).
- **Edad:** mes y año de nacimiento. Alcanza para calcular la edad a la fecha de cada visita sin guardar el día exacto.
- **Rama de procedimientos** (lista cerrada, armada desde el protocolo aprobado): la cohorte o brazo que cambia **qué procedimientos se hacen**
  (por ejemplo «con farmacocinética» / «sin farmacocinética»). **No** la asignación de tratamiento cegada: ver riesgos.

No se agrega nada más: ni nombre, ni documento, ni fecha completa, ni texto libre.

## 2. Dónde se guardan (la menor exposición)
- Tabla nueva `subject_attributes`, de **solo agregar** (igual que `subject_visits` y `study_delegations`): una corrección es una fila nueva, la vigente
  es la última; no se edita ni se borra, con bloqueo por disparadores.
- Cada dato en una columna cifrada con sufijo `_encrypted` (`sex_encrypted`, `birth_month_encrypted`, `arm_encrypted`), y anotada en la prueba de
  leakage (regla R5). En claro solo van los identificadores estructurales: organización, estudio, sujeto, quién cargó y cuándo.
- Se descifra **en el servidor y de a un sujeto por vez**, para armar la ficha. No hay consultas por sexo ni por edad en SQL, ni listados masivos.
- No se mezcla con `patient_profiles.profile_encrypted`: ese perfil lo escribe un modelo de lenguaje y puede equivocarse; estos tres datos los carga
  una persona y valen como fuente.
- Estos datos **no** se mandan al modelo de lenguaje ni al dictado. Solo los usa el filtro, dentro del servidor.

## 3. Cómo se carga cada dato y quién
- Desde la ficha del sujeto, con **desplegables** (sexo, rama) y mes/año (nacimiento). Sin texto libre.
- La edad que ya sacó el modelo del dictado puede aparecer como **sugerencia** («el dictado menciona 54 años»). Nunca se guarda sola: una persona la
  acepta o la corrige. Si no hay nadie que la acepte, el dato sigue sin cargar.
- Quién: personal con acceso al estudio y delegación vigente para «visitas» (tabla de delegaciones, #306 y #307). Si el estudio todavía no tiene
  delegaciones cargadas, la administración de accesos. Ver D-P1.
- Toda carga y corrección va dentro de `auditedWrite`, con acciones de auditoría nuevas (`subject_attributes.recorded`), sin el valor en el registro
  de auditoría: solo qué campo, quién y cuándo.

## 4. Cómo decide el filtro
La condición escrita en #304 sigue siendo lo que se lee y se aprueba. Se le suma, **opcionalmente**, una regla estructurada que escribe y aprueba la
misma persona al mismo tiempo, con desplegables: sexo (uno o más), edad mínima y máxima, rama (una o más). Solo esa regla estructurada filtra.

Para cada procedimiento hay tres estados, siempre separados (un dato que falta no es un «no»):
1. **Corresponde:** no tiene regla, o el paciente cumple la regla con datos cargados.
2. **No corresponde:** tiene regla y el paciente, con **todos** los datos que la regla usa cargados, no la cumple.
3. **A revisar:** tiene regla y falta algún dato del paciente que esa regla usa. Se muestra marcado «falta cargar sexo/edad/rama para decidir», con
   un enlace para cargarlo. **Nunca** se esconde ni se da por «no corresponde».

Reglas de la pantalla:
- «No corresponde» no se esconde: va plegado en un desplegable «No corresponden a este paciente (N)», con el motivo («solo mujeres», «de 18 a 65
  años», «rama B»). Así quien atiende puede verlo y corregir un dato mal cargado.
- Sin regla estructurada el procedimiento se comporta como hoy (se muestra completo). Nada cambia para los protocolos ya cargados.
- El filtro se calcula a la fecha de la visita, no a la de hoy.
- Alphi no impide registrar un procedimiento marcado «no corresponde»: orienta y deja constancia (igual que la delegación en el turno, D2).

## 5. Migración propuesta (solo descripción, sin escribirla)
- Una migración nueva, de solo agregar y repetible, con snapshot de Neon antes de aplicar y vuelta atrás en `packages/db/rollback/`.
- Tabla `subject_attributes`: id, organización, estudio, sujeto, las tres columnas cifradas (cada una puede ser vacía: vacío = «no cargado»), quién
  la cargó y cuándo. Claves foráneas con la organización, índice por (organización, estudio, sujeto, cargado el) para tomar la última fila, disparadores
  que bloquean modificar, borrar y vaciar, y prueba que lee el SQL como en `migration-0035.test.ts`.
- La regla estructurada **no necesita migración**: vive dentro del JSON del cronograma (`study_specs`), como ya vive `procedureConditions`.
- Se necesitan acciones nuevas en `auditAction` y las dos rutas nuevas en la lista de escrituras auditadas de la prueba de leakage.
- Orden de PR sugerido: (1) tabla y carga desde la ficha; (2) regla estructurada en las condiciones; (3) filtro en la ficha de visita y en el
  dictado de la visita.

## 6. Riesgos de privacidad y alternativas descartadas
Riesgos:
- **Reidentificación:** sexo + mes/año de nacimiento + sitio, en un estudio chico, puede señalar a una persona. Por eso van cifrados, sin consultas
  masivas, sin salir al modelo de lenguaje y sin aparecer en auditoría ni en registros.
- **Ciego:** la asignación de tratamiento de un estudio ciego no se guarda nunca en Alphi. La «rama» es solo de procedimientos; si el protocolo la
  liga a la asignación, esa rama no se carga (ver D-P3).
- **Filtro que esconda algo necesario:** se evita porque «no corresponde» nunca se oculta del todo y el dato faltante nunca es «no corresponde».
- **Dato mal cargado:** la fila vigente es la última, queda el historial, y la pantalla muestra de dónde sale cada marca.

Alternativas descartadas:
- Fecha de nacimiento completa: más identificante y no hace falta para umbrales por edad.
- Columnas en claro en `subjects`: rompe R5 y el principio de sujeto sin datos personales.
- Tomar sexo y edad automáticamente del texto del dictado: el modelo se equivoca y el dato sería invisible; se ofrece solo como sugerencia.
- Evaluar con un modelo de lenguaje la condición escrita en texto libre: no es repetible ni auditable.
- Esconder lo que «no corresponde» o bloquear si falta un dato: en un ensayo, omitir un procedimiento es peor que mostrar uno de más.

## 7. Decisiones que necesito de Santiago (con la propuesta por defecto)
| # | Pregunta | Por defecto |
|---|---|---|
| D-P1 | ¿Quién carga sexo, nacimiento y rama del sujeto? | Quien tenga acceso al estudio y delegación vigente para «visitas»; si no hay delegaciones cargadas, la administración de accesos. |
| D-P2 | ¿Edad como mes y año de nacimiento, o solo edad en años, o fecha completa? | Mes y año de nacimiento (calcula la edad a cada visita sin guardar el día). |
| D-P3 | ¿Qué rama se guarda? | Solo ramas que cambian procedimientos; nunca la asignación de tratamiento de un estudio ciego. Si el protocolo las liga, esa rama no se carga y sus procedimientos quedan «a revisar». |

Si no hay respuesta, avanzo con los valores por defecto y lo anoto como decisión tomada bajo mando total.
