# Paquete de visita — salida limpia hacia cualquier historia clínica (HCE)

- **Estado:** propuesto (16/12/2026). Solo documentación; nada construido todavía.
- **Mandato de Santiago (16/12):** Alphi no es una HCE; ayuda a cualquier HCE. El dolor principal es que el médico **pierde tiempo pasando datos a mano**. Cliente: **centros de investigación**, cada uno con una HCE distinta.
- **Plan acordado:** un **paquete por visita**, listo para trasladar:
  - **Nivel A:** copiar y pegar hoy.
  - **Nivel B:** exportación estándar (p. ej. FHIR Bundle o PDF firmable), sin adaptador por centro.
  - **Nivel C:** adaptadores por plataforma (etapa posterior).

---

## 1. Qué produce HOY el dictado al terminar una visita (solo lectura del código)

«Terminar» aquí significa: el médico revisó el borrador en pantalla y pulsó **Guardar evolución**. Hasta ese momento nada clínico del dictado va al servidor (solo transcripción en el navegador).

### 1.1 Flujo en una frase

```
Grabar o subir audio → transcribir en el equipo → borrador por apartados o texto corrido
→ revisión en el cuadro de texto → Guardar evolución → texto cifrado en base + registro de auditoría
→ (opcional) subida de grabaciones por toma → propuesta de perfil para aceptar o descartar
```

Base normativa del dictado: `docs/decisions/consulta-dictada.md`.

### 1.2 Estructura del resultado que queda guardado

| Pieza | Qué es | Dónde se define / produce |
| --- | --- | --- |
| **Texto de la evolución** | Una sola cadena multilínea. En modo **bloques**: líneas `Título: texto` o `Título: No mencionado` (`packages/clinical/dictation/template.ts` L10–107, `NOT_MENTIONED` L118; `composeEvolutionDraft` en `draft.ts` L83–94). En modo **narrativo**: solo lo dicho, sin renglones «No mencionado» (`draft.ts` L84–89, `detectLayout` L75–81). | El cuadro en `subject-evolution-client.tsx` L689–696; contenido enviado al POST L382–384. |
| **Apartados de la plantilla** | Apertura, Motivo, Evolución, Medicación, Eventos adversos, Signos vitales, Examen físico, Laboratorio, Evaluación, Criterios/desvíos, Plan, Próxima visita. | `template.ts` L10–107. |
| **Rótulo de visita** | Campo opcional «¿Qué visita es?» (lista del cronograma del estudio, no texto libre). | UI `subject-evolution-client.tsx` L704–718; validación servidor `evolutions/route.ts` L135–138 (`isAllowedVisitLabel`, `visit-labels.ts`). |
| **Metadatos de dictado (`source`)** | Solo si hubo dictado: `kind: 'dictation'`, duración, modelo y revisión, cantidad de correcciones, bloques sin mencionar, layout, repeticiones del transcriptor, tomas; `confirmedSubjectCode` en tránsito y `subjectConfirmed` en auditoría. **Sin texto dictado.** | Esquema `schemas.ts` L23–46; POST arma `auditSource` L126–133; auditoría L171–177. |
| **Tomas de dictado** | Número de tomas (`dictationTakes` en fila de evolución; audios por `take` 1…5). | `clinical-evolutions.ts` L27–32; `schemas.ts` L40–44; subida tras guardar `subject-evolution-client.tsx` L423–428. |
| **Respuesta al guardar** | `id`, `visitLabel`, `content` (eco), `piiWarnings`, `profileProposal` (`pending` \| `none` \| `failed`), `createdAt`. | `evolutions/route.ts` L206–215. |

### 1.3 Qué queda marcado como faltante (hoy no es un «no» clínico)

| Señal | Significado | Evidencia |
| --- | --- | --- |
| **`No mencionado` en el texto** | El apartado no se oyó en modo bloques; **no** afirma que el dato sea negativo. | `template.ts` L7–8, L118; `draft.ts` L103. |
| **Lista `missing` en el borrador** | Ids de apartados no nombrados (control en UI; en narrativo es lista aparte, no va al texto). | `draft.ts` L25–26, L103; aviso UI `dictation-panel.tsx` L820–825. |
| **`missingBlocks` en auditoría** | Conteo de líneas del texto guardado que terminan en «No mencionado» (recalculado al guardar). | `subject-evolution-client.tsx` L385–391; `dictation-panel.tsx` L260 (borrador inicial). |
| **Criterios de elegibilidad `unknown` + `missing`** | Dato que falta para decidir un criterio; la guía de dictado pide frases para completar. **No** se escribe «no» por omisión. | `screening-engine.ts` (p. ej. L203, L319–362); guía `study-prompts.ts` L63–73. |
| **Presencialidad `no_data`** | Falta posición de paciente o médico; **jamás** se traduce a «no presencial». | `presence.ts` L8–9, L64–67. |
| **Ubicación sin GPS** | Motivo cerrado: `denied` \| `no_signal` \| `unsupported`. | `location-evidence.ts` L15–17, L42–43. |

### 1.4 Dónde se guarda

| Dato | Tabla / destino | Inmutabilidad |
| --- | --- | --- |
| Texto de evolución | `clinical_evolutions.content_encrypted` | Filas nuevas por cada guardado; no hay edición de evolución guardada. |
| Autor, visita, tomas | `clinical_evolutions` (`author_user_id`, `visit_label`, `dictation_takes`, `created_at`) | `clinical-evolutions.ts` L24–33. |
| Origen dictado | Registro de auditoría `evolution.create` → `metadata.source` | `evolutions/route.ts` L164–177 (`auditedWrite`). |
| Grabación (si cupo) | `dictation_audios` (por evolución y `take`) | `dictation-audios.ts` L18–58; retención y `purged_at`. |
| Extracción a perfil | Propuesta pendiente de humano (`proposeProfileFromEvolution`) | `evolutions/route.ts` L181–194. |

### 1.5 Qué se cifra

| Campo | Mecanismo |
| --- | --- |
| Contenido de evolución | `encryptClinicalContent` → `@ichtys/crypto` AES-256-GCM (`phi-fields.ts` L10–18; comentario en `clinical-evolutions.ts` L8–9). |
| Audio y segmentos | `content_encrypted`, `segments_encrypted` en `dictation_audios` (`dictation-audios.ts` L40–47). |
| Constancia del paciente | `consent_text_snapshot_encrypted`, `strokes_encrypted` (`subject-consents.ts` L48–51). |
| Coordenadas de presencialidad | `latitude_encrypted`, `longitude_encrypted`, `accuracy_m_encrypted` (`location-evidence.ts` L38–41). |

En claro quedan identificadores, listas cerradas, conteos, huellas SHA-256, fechas de servidor donde aplica (véase prueba `clinical-fields-encrypted.test.ts`).

### 1.6 Datos de visita, consentimiento, presencialidad y delegaciones (existen hoy; no van en el POST de evolución)

Estos datos **podrían** enriquecer un paquete de visita futuro; hoy **no** se empaquetan al guardar el dictado.

| Tema | Qué hay | Evidencia |
| --- | --- | --- |
| **Visita registrada (cronograma)** | Filas `subject_visits` (`completed` / `voided`), nombre de visita, fecha, agenda, quién registró. | `subject-visits.ts` L10–48. |
| **Visita en la evolución** | Solo `visit_label` en la nota (opcional). | `evolutions/route.ts` L155. |
| **Constancia de lectura y conformidad** | Copia cifrada del texto visto, trazo, versiones y huellas; filas inmutables. | `subject-consents.ts` L7–57; tarjeta en `subject-evolution-client.tsx` L644–645. |
| **Presencialidad** | Dos tomas de evidencia (`consent` paciente, `recording` médico); evaluación `verified` \| `far` \| `no_data`. | `location-evidence.ts` L9–19; `presence.ts` L1–14, L64–77. |
| **Delegaciones del equipo** | `study_delegations` (otorgada/revocada, tareas, vigencia); orienta agenda, no firma la evolución. | `study-delegations.ts` L16–45; `delegacion-equipo-estudio.md`; `delegation-service.ts`. |
| **Profesional asignado al turno** | `agenda_items.assigned_user_id` y motivo si no hay delegación de visitas. | `agenda.ts` (grep en schema); `agenda-board.tsx` L125–128. |

---

## 2. Decisión propuesta: contenido del paquete de visita

Un **paquete** = una visita concreta de un sujeto en un estudio, en un momento, con **mínimo necesario** para trasladar a otra HCE **sin datos de más**.

### 2.1 Identificación (siempre por código, nunca por nombre en el paquete saliente)

- `organizationId` / `studyId` (internos Alphi) o códigos de centro que el adaptador mapee.
- **`subjectCode`** (el que ya usa la pantalla).
- **`visit`**: nombre del cronograma (`visit_label` y/o `subject_visits.visit_name` + `occurred_on` si existe registro).
- **`recordedAt`**: instante del servidor al cerrar la visita (primera versión del paquete).
- **`author`**: identificador del profesional que guardó la evolución (hoy `author_user_id`; nombre legible solo si la organización lo configura y la ley lo permite).
- **`packageVersion`**: entero ≥ 1; **cada cambio sustantivo del contenido exportable crea versión nueva**, nunca se pisa la anterior.

### 2.2 Cuerpo clínico exportable

- **`sections`**: mismos apartados que el dictado, cada uno con:
  - `id` (p. ej. `vitales`),
  - `title`,
  - **`valueStatus`**: `stated` \| `not_mentioned` \| `unknown` (véase §2.4),
  - `text` solo si `stated` (texto listo para pegar en la HCE del centro).
- **`freeText`**: opcional, texto corrido si no hubo plantilla por bloques.
- **`flags`**: avisos que hoy ve el médico antes de guardar (correcciones dictadas, repeticiones del transcriptor, dosis fuera de rango, etc.) **como metadatos**, no como diagnóstico.

### 2.3 Evidencias sin coordenadas (privacidad)

Incluir **hechos**, no lat/long en el paquete saliente:

- **Consentimiento:** `consentRecorded` (sí/no), `consentTextVersion`, `consentRecordedAt` (servidor), huella del texto (`consentTextSha256`). **No** el trazo ni el snapshot completo salvo que Calidad autorice un anexo separado.
- **Presencialidad:** `presenceStatus`: `verified` \| `far` \| `no_data`; si `no_data`, `missingSide`: `consent` \| `recording` \| `both`. **Sin** distancia ni coordenadas en nivel A/B por defecto.
- **Delegación (opcional):** si el turno tenía médico asignado, `assignedUserId` y si había delegación vigente para `visitas` en esa fecha (constancia, no sustituye al CRF del patrocinador).

### 2.4 Tres estados para datos faltantes (regla de Santiago)

| Estado | Significado | Ejemplo en paquete |
| --- | --- | --- |
| **`stated`** | El texto afirma o describe el dato. | «Presión arterial 132 sobre 84». |
| **`not_mentioned`** | El apartado no se dictó / no figura; **no es negación clínica**. | Apartado vitales con `not_mentioned` (equivalente a «No mencionado»). |
| **`unknown`** | Se necesita el dato para algo (criterio, presencialidad, laboratorio) y **no está resuelto**. | Criterio 4 en `unknown`; presencialidad `no_data`. |

**Prohibido** en el paquete: convertir `not_mentioned` o `unknown` en «No» / «Negativo» en campos estructurados.

### 2.5 Qué NUNCA lleva el paquete

- Audio crudo, segmentos ni modelos de voz.
- Coordenadas GPS (salvo política explícita futura y legalmente fundada).
- Datos de otros sujetos, chat interno, embeddings, protocolo completo.
- Identificadores directos del paciente si el centro exporta solo con `subjectCode` (nombres, DNI, teléfono).
- Secretos, claves, tokens.

---

## 3. Formatos: nivel A y cómo B los reutiliza

### Nivel A — Copiar/pegar (primero)

- **Salida:** texto plano por apartado + bloque corto de cabecera (código sujeto, visita, fecha, autor, versión del paquete).
- **Faltantes:** líneas explícitas «[vitales: no mencionado]» o «[criterio 4: sin dato]», nunca «No».
- **Implementación futura:** botón «Copiar paquete de visita» que serializa lo de §2 desde evolución + constancias enlazadas; **sin** nuevo almacenamiento obligatorio (lee lo ya guardado).

### Nivel B — Estándar (reutiliza el mismo modelo)

- **Mismo JSON canónico** que alimenta el nivel A.
- **FHIR:** `Bundle` tipo `document` con `Composition` + `Observation` / `Condition` / `MedicationStatement` solo donde `valueStatus === stated`; campos omitidos o `DataAbsentReason` = `unknown` / `asked-unknown`, **nunca** `negation` por omisión.
- **PDF:** render del mismo JSON (plantilla por organización); hash del PDF = prueba de integridad de esa versión.

### Nivel C — Adaptadores

- Un adaptador por HCE = mapeo `sections[]` → campos del centro + autenticación del hospital. Fuera de alcance de este ADR.

---

## 4. Versionado e inmutabilidad

- Cada **versión** del paquete tiene: `packageVersion`, `generatedAt`, `generatedBy`, `contentHash` (del cuerpo exportable).
- La **evolución guardada** ya es append-only a efectos prácticos (anulación = `evolution_voids`, no borrado silencioso).
- Si el médico corrige **antes** de guardar, solo existe la versión guardada. Si en el futuro hubiera **revisión** post-guardado, cada revisión = nueva fila y **`packageVersion++`**.
- Las constancias de consentimiento y las filas de `subject_visits` ya son **solo agregar** (disparadores/migraciones): el paquete referencia ids, no reescribe historial.

---

## 5. Marco legal por región (configurable por organización)

La organización elige un **perfil legal** (lista cerrada). El paquete incluye `legalProfile` y los textos de ley aplicables **como metadatos de cumplimiento**, no como asesoramiento jurídico.

| Perfil | Referencias que el producto declara alinear (detalle en `consulta-marco-legal.md` y compliance/) |
| --- | --- |
| **Argentina** | Ley 26.529 (historia clínica); Ley 25.326 (datos personales); referencia ANMAT **solo como pendiente de verificación con Calidad** — **no** citar disposiciones como cumplidas sin esa revisión. |
| **Estados Unidos** | HIPAA; FDA 21 CFR Part 11 cuando el centro trate el registro como electrónico firmado (firma conforme sigue abierta en Ichtys). |
| **Unión Europea** | GDPR (art. 9 datos de salud); trazabilidad y minimización. |
| **Brasil** | LGPD (datos sensibles de salud). |

**Configuración:** `legalProfile` + retención máxima del paquete exportado + si el PDF exige firma electrónica local del centro.

---

## 6. Consecuencias

**Habilita:** menos retrabajo manual en centros con HCE distintas; un solo modelo interno para copiar/pegar, FHIR y PDF; trazabilidad clara de faltantes.

**No hace todavía:** conector a ninguna HCE; no cambia la plantilla del dictado; no mueve audio fuera de Alphi; no decide si el dictado es documento fuente.

**Costo esperado:** una ruta de lectura y serialización; pruebas sobre fixtures del dictado existentes (`packages/clinical/dictation/`).

---

## 7. Preguntas abiertas (Santiago / Calidad)

1. **Fuente de verdad:** ¿El texto guardado tras dictado es el **documento clínico fuente**, o la HCE del centro sigue siendo la fuente y Alphi solo entrega un **borrador certificado**?
2. **Grabación de audio:** ¿Entra alguna vez en el paquete (hash, enlace interno) o **nunca** sale del perímetro Alphi?
3. **Constancia del paciente:** ¿Alcanza evidencia resumida (§2.3) o el centro exige PDF del trazo / texto completo?
4. **Presencialidad:** ¿Basta `verified` \| `far` \| `no_data` sin metros, o algún sponsor pide distancia umbral en el expediente?
5. **ANMAT / soporte electrónico:** Qué exige el centro en Argentina — **disposición vigente no verificada en este ADR**; Calidad debe confirmar antes de prometer cumplimiento.
6. **Apartados vs HCE del centro:** ¿Se congela la plantilla actual del dictado o se parametriza por centro? (véase `apartados-historia-clinica-del-centro.md`, propuesta sin implementar).
7. **Código sujeto vs identificador del centro:** ¿El paquete lleva solo `subjectCode` del estudio o también un id interno del centro (mapping manual)?
8. **Firma:** ¿El paquete sale sin firma (nivel A), con firma Alphi (futuro `firma-con-clave-personal.md`), o solo firma en la HCE destino?
9. **Visitas:** ¿El paquete se arma al **guardar evolución**, al **marcar visita en `subject_visits`**, o solo cuando ambos coinciden?
10. **Datos de elegibilidad:** ¿Van criterios `unknown`/`missing` en el paquete o solo el texto narrativo de la evolución?

---

## 8. Referencias internas

- `docs/decisions/consulta-dictada.md` — flujo de dictado y bloques.
- `docs/decisions/enlace-frase-audio.md` — segmentos cifrados (no exportables por defecto).
- `docs/decisions/apartados-historia-clinica-del-centro.md` — gap con HCE de consultorio.
- `docs/decisions/delegacion-equipo-estudio.md` — delegaciones y agenda.
- `docs/decisions/phi-field-encryption.md` — cifrado en reposo.