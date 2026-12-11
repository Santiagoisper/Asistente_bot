# D26 — Teléfono como micrófono y consentimiento por QR

- **Estado:** propuesta construida (Paquete A: el servidor del enlace). La decisión de fondo es de Santiago (11/12/2026); los detalles técnicos son de Claude y están marcados.
- **Fecha:** 2026-12-11
- **Decisores:** Santiago (decisión de fondo), Foreman (contrato único del brief), Calidad/Legales (pendiente: validez legal de la constancia, no verificada).
- **Tags:** db | auth | compliance | ux
- **Reemplaza a:** nada. Amplía D1/D14 (docs/decisions/consulta-dictada.md) en un punto que ahí estaba abierto.

## Contexto

Dos pedidos de Santiago con una misma raíz: el paciente está en el consultorio y puede hablar encima mientras el médico dicta.

1. **El teléfono como micrófono de la computadora**, enganchado con QR. Hoy el audio vive en el navegador del médico y sale al guardar (D1/D14); pedirle silencio al paciente no se puede, y ninguna defensa actual cubre voces pisadas. Si el micrófono fuese el del teléfono del paciente, las voces se separan por distancia: el médico dicta en la computadora, el paciente habla al teléfono.
2. **El consentimiento informado**: el paciente lo lee y marca su conformidad con el dedo en su teléfono, vía el mismo QR, y el trazo y el texto vuelven a la computadora.

El problema de fondo: **el teléfono no tiene cuenta y no puede tenerla**. El paciente no inicia sesión en nada. Su única llave tiene que ser el QR que el médico le muestra. Y todo lo que viaje por esa llave pasa por el servidor, que hasta hoy nunca tocaba el audio antes del guardado.

## Decisión

### 1. El enlace (phone_links)

- Un enlace por QR: 32 bytes aleatorios en base64url, **solo su hash SHA-256 en la base**. El token en claro viaja una única vez, en la respuesta de quien crea el enlace; después existe solo en el teléfono.
- Un enlace tiene **un solo propósito** (`mic` o `consent`), un solo sujeto y un solo estudio, y **vence en minutos** (default: 15; configurable con `PHONE_LINK_TTL_MINUTES`, 1 a 60).
- Lo que el teléfono envía (audio o constancia) vive **cifrado con la misma clave de los datos clínicos** (`@ichtys/crypto`, R5) en un sobre aparte (`phone_link_payloads`), **un solo envío por enlace** (índice único en la base, no solo lógica), y **vence solo**: nunca más de 15 minutos desde el envío y nunca más allá de su enlace. Al ser retirado por la computadora, el contenido se destruye en el mismo momento de la entrega; vencido sin retirar, se destruye al primer toque (el polling de la computadora es la limpieza).

**Por qué el vencimiento es corto y así.** El sobre no es un archivo de historia clínica: es un pasaje de mano en mano. La ventana de 15 minutos cubre el intercambio real (el teléfono envía, la computadora retira en segundos con su polling) y deja el riesgo mínimo: un token filtrado o una base comprometida expone, como mucho, 15 minutos de un sobrante. «15 minutos o al ser recibido por la computadora, lo que ocurra primero» es el compromiso del brief; lo recibido ya no es asunto del enlace.

### 2. Por qué el audio pasa por el servidor, y qué NO hace el servidor con él

Hasta D14, el audio salía del navegador recién al guardar. El teléfono rompe eso: lo que graba el teléfono **tiene que pasar por el servidor antes** de llegar a la computadora, porque el teléfono solo conoce el QR.

Lo que el servidor hace: recibir los bytes, cifrarlos, guardarlos en el sobre, entregarlos UNA vez a la computadora del médico que los pide con sesión, destruirlos.

Lo que el servidor **no** hace:

- **No transcribe.** La transcripción sigue corriendo en el navegador de la computadora, por el flujo EXISTENTE de audio.ts → transcriber, sin cambiar el modelo. El servidor es un correo, no un oyente.
- **No envía el audio a ningún proveedor externo** (ni transcripción, ni reconocimiento de voz, ni nada): el audio solo se mueve entre el teléfono, el sobre cifrado y la computadora del médico.
- **No lo conserva**: destruido al retirar o a los 15 minutos, lo que pase primero.
- **No deja rastro con contenido**: la auditoría registra creación, canje, envío, retiro, revocación y vencimiento con propósito, tamaños y huellas — sin texto, sin audio, sin trazo (R3: auditoría sin contenido clínico).

El costo aceptado: el audio hace un salto extra por el servidor (latencia). La ganancia: el micrófono puede estar junto a la boca del paciente sin pedirle silencio, y ninguna voz pisada entra a la grabación del médico.

### 3. El propósito `consent`: constancia de lectura y conformidad (R7)

La pantalla del teléfono se llama **«Constancia de lectura y conformidad»**; nunca «firma». El trazo con el dedo NO es firma electrónica conforme: sin identidad verificada del paciente, no puede llamarse así (docs/decisions/firma-con-clave-personal.md, regla R7 del marco normativo). **La validez legal de esta constancia la decide Calidad/Legales; no está verificada.** Si el estudio exige firma, la constancia la complementa, no la reemplaza.

Lo que se guarda: el texto tal como se mostró, su huella SHA-256 y su versión, el «Estoy de acuerdo», el trazo del dedo (puntos con posición y tiempo) y cuándo. Todo cifrado, todo dentro del vencimiento del sobre.

**Decisión técnica con hueco declarado:** el texto que hoy se muestra es la **constancia de la plataforma, versión `v1`** (lib/phone-links/consent-text.ts). No es el consentimiento informado propio del estudio: ese documento aún no vive en la base. Cuando exista el documento por estudio, el único punto a cambiar es `resolveConsentText` — el resto (huella anclada al crear, texto servido por versión, huella verificada al recibir) ya está construido y no cambia. Cambiar el texto sin cambiar la versión rompe los enlaces vivos a propósito: la conformidad marcada sobre OTRO texto no vale como constancia de este (rechazo `consent_text_changed`).

### 4. Quién puede qué

- **El teléfono** (sin cuenta): puede abrir el enlace (ver propósito, vencimiento y, en constancias, el texto), y enviar UNA vez su carga. Nada más: la respuesta de apertura no incluye ni nombre ni código del sujeto, ni estudio, ni organización. Rutas públicas con límite de tasa por IP y por token (el eje del token cuenta el hash, para no dejar el token en claro en ningún registro).
- **El médico** (sesión con rol clínico del estudio): crea el enlace, consulta su estado, retira la carga (una vez) y lo revoca. Todo con el alcance de siempre (organización, estudio, sujeto del acceso validado): un linkId ajeno es como uno inexistente.

## Consecuencias

- **Habilita:** el micrófono junto al paciente sin pedir silencio; la constancia de lectura sin cuenta del paciente; la base con solo huellas del token.
- **Cierra (a propósito):** reusar el token (un solo envío, un solo retiro); que el contenido viva más de 15 minutos; que el teléfono vea cualquier dato del sujeto; que el servidor transcriba o escuche.
- **Riesgos aceptados:** el audio pasa por el servidor (mitigado: cifrado en reposo, vida corta, sin transcripción ni proveedores, entrega única auditada); la constancia no reemplaza ninguna firma legal (pendiente Calidad/Legales).
- **Pendientes:** el consentimiento informado por estudio en la base (hoy solo la constancia de plataforma v1); la pantalla del teléfono (Paquete B) y el botón «Usar teléfono» con QR en la computadora (Paquete C), ambos contra este mismo contrato; medir el tope de tamaño del audio del teléfono con uso real (hoy el mismo del dictado: 4 MB).
