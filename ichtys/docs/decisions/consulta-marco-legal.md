# Consulta asistida: marco legal y evolución clínica (prototipo)

Estado: PROTOTIPO, sin montar en ninguna pantalla. Apilado sobre el PR #254 (borrador).

> **Esto NO es una firma electrónica.** La regla R7 de la línea de base (`docs/compliance/REGULATORY-BASELINE.md`) prohíbe
> presentar una acción como «firma» mientras no exista una conforme. Lo que hay es un **registro de aprobación**
> (quién, cuándo, qué significa, sobre qué contenido exacto). Sus piezas (`approved_by`, `approved_at`, `meaning`,
> `revision_hash`) son insumos que la futura confirmación con clave personal (`firma-con-clave-personal.md`)
> va a reutilizar; hoy **ninguna pantalla puede llamarlo firma**.
>
> **Esto no es un dictamen legal.** Es la traza de qué norma exige qué y cómo lo cumple el código, para que un
> abogado o Calidad lo valide. Lo marcado «no verificado» no se pudo comprobar en la fuente.

## Los tres puntos y qué se hizo

| # | Pregunta | Resolución en código |
|---|----------|----------------------|
| 1 | ¿Qué rol aprueba? | Se mantiene `clinical.author` (solo `investigator`). Se agrega el **significado** del registro de aprobación como lista cerrada (`aprobacion_responsable`, columna `consulta_aprobaciones.meaning`): la fija el servidor y la base la refuerza con un `CHECK` en la 0030. |
| 2 | ¿Se guardan huellas de voz? | **No.** Ya lo hacen cumplir el código y sus pruebas. Se documentan los requisitos para habilitarlo (abajo). |
| 3 | ¿Aprobar crea la evolución? | **Paso aparte**, `POST …/consultas/[consultaId]/evolucion`. Aprobar no cambia. Solo quien aprobó, una vez por consulta, con el texto exacto de la revisión aprobada. |

## Matriz de requisitos

| Requisito | Norma | Cómo se cumple | Queda pendiente |
|-----------|-------|----------------|-----------------|
| Historia clínica íntegra, con autor y hora | Ley 26.529 arts. 13 y 18; Decreto 1089/2012 arts. 13 y 18 | Cadena de revisiones con hash sha256; solo se agrega. Autor y hora los pone el servidor | Plazo de guarda: ver «Huecos» |
| Registro con nombre, fecha/hora y significado | 21 CFR 11.50 | **Preparatorio, no cumplido mientras rija R7.** `approved_by`, `approved_at`, `meaning` (lista cerrada; el cuerpo estricto rechaza mandarlo) | **Nombre** de quien aprueba: hoy solo el identificador; depende de Clerk (#98 paso 7). Y falta la firma electrónica conforme |
| Firma ligada al registro | 21 CFR 11.70 | **Preparatorio, no cumplido mientras rija R7.** `revision_hash` liga la aprobación a una revisión exacta; una revisión vieja da 409 (`stale`) | Falta la firma electrónica conforme que se ligue |
| Re-autenticación al confirmar | 21 CFR 11.200 | — | Depende de Clerk (#98 paso 7). No cumplido |
| Trazabilidad / ALCOA+ de datos fuente | ICH E6(R3) | El texto de la evolución son exactamente las frases aprobadas, sin retranscribir; auditoría con ids y hash, nunca texto | — |
| Soporte electrónico de la historia clínica | Ley 26.529; ANMAT Disp. 7516/2025 (vigente desde 1/12/2025, deroga la 6677/2010) | Registro auditado (`consulta.create`, `consulta.revision.save`, `consulta.approve`, `consulta.evolution.create`) | Verificar con Calidad qué exige la 7516/2025 al sistema; el texto de la ANMAT 4385 **no verificado** (PDF ilegible) |
| Datos de salud = dato sensible | Ley 25.326 arts. 5 y 7; GDPR art. 9 | Contenido cifrado; ninguna columna en claro lleva texto clínico (prueba de fuga) | Reforma de la Ley 25.326: vigencia **no verificada** |
| Dato biométrico | Ley 25.326; GDPR art. 9; EDPB 02/2021 | La huella de voz nunca va al navegador ni a la base; solo se guarda `{id, inicioMs, finMs, texto, rol}` | Ver «Huellas de voz» |

## Quién puede aprobar (decisión de Santiago, 9/12/2026)

Solo aprueba quien hizo la consulta: `aprobarGuardada` compara `consultas.created_by` con quien aprueba y, si no
coinciden, devuelve `not_creator` (HTTP 403) sin guardar ni auditar nada. Otro colega con el mismo rol no puede.
Lo vigila `guardado.test.ts` (con mutación: sin la guardia la prueba falla). Para separar voces, el camino elegido es
**separar por canales** (una persona por micrófono), sin dato biométrico; la huella de voz sigue deshabilitada.

## Quién puede crear la evolución

Solo quien aprobó la consulta (`approved_by`). Un segundo investigador no la crea a nombre de un colega:
el autor de la evolución es quien aprobó. La ruta exige además `clinical.author` y el límite de ritmo
`evolution_write`. Una sola evolución por consulta y una sola consulta por evolución (índices únicos).
Las correcciones posteriores van por el anulado D24 que ya existe (`evolution_voids`).

## Huellas de voz: requisitos antes de habilitarlas

La regla de no guardar huellas **sigue vigente**. Para cambiarla hacen falta, todos:

1. Consentimiento explícito y por escrito del médico.
2. Alternativa no biométrica real (EDPB 02/2021: sin alternativa el consentimiento no es libre). Hoy el servidor fija los roles; una alternativa manual choca con esa regla y es **decisión de Santiago**.
3. Evaluación de impacto (DPIA) si se opera en la UE.
4. Consentimiento informado del paciente que cubra la grabación (el audio sigue siendo dato de salud).

Pendiente de opinión legal formal.

## Huecos conocidos (no los resuelve este PR)

- **No hay firma electrónica conforme** (R7). Ver `firma-con-clave-personal.md`: sigue en propuesta, sin construir.
- **Firma electrónica frente a firma digital.** El Decreto 1089/2012 art. 13 remite a la Ley 25.506. Ni este registro de aprobación ni las evoluciones actuales tienen firma digital.
- **Plazo de guarda de 10 años frente al borrado en cascada.** Las claves foráneas de `consulta_evoluciones` borran en cascada con la consulta, el sujeto o el estudio. Hay que decidir si la historia debe sobrevivir a esos borrados.
- **Atribución.** Hoy aprueba cualquiera con `clinical.author`, no necesariamente quien creó la consulta. Exigirlo es decisión de Santiago.
- **Ley 26.812:** no se cita; no se pudo verificar.

## Dos escritores de evoluciones

La ruta POST de evoluciones y este camino escriben en `clinical_evolutions`. Comparten las piezas que deciden
(rótulo de visita permitido, detección de datos personales, cifrado, auditoría `evolution.create` en la misma
transacción, propuesta de perfil fuera de la transacción); `evolucion-paridad.test.ts` lo vigila. Además se audita
`consulta.evolution.create` sobre la consulta. El POST existente no se tocó: su prueba OQ mockea
`auditedWrite` y refactorizarlo la rompería.

## Migración 0030

Aditiva e idempotente: una columna con valor por defecto y `CHECK` (`meaning`) y una tabla nueva (`consulta_evoluciones`).
Se puede aplicar antes que el código. Vuelta atrás: `packages/db/rollback/0030_revert.sql` (no toca las
evoluciones ya creadas; solo pierde el vínculo con su consulta). Aplicarla a una base real requiere el sí de Santiago.
