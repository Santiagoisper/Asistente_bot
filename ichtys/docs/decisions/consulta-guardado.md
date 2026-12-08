# Consulta asistida: guardado y aprobación (prototipo)

Estado: PROTOTIPO, sin montar en ninguna pantalla. Depende del PR #253 (borrador).

## Qué se guarda
- `consultas`: los tramos (id, tiempos, texto, rol) y los avisos, cifrados. Los fija el servidor al crear.
- `consulta_revisiones`: la cadena de revisiones de la nota (cifrada), con hash y hash previo en claro.
- `consulta_aprobaciones`: una por consulta: hash aprobado, avisos confirmados, quién y cuándo.
- NO se guarda la huella de voz ni la similitud (dato biométrico; la decisión legal, Ley 25.326, sigue pendiente).
- Todo se agrega, nada se modifica ni se borra. Una edición es una revisión nueva.

## Reglas que hace cumplir el servidor
- El navegador manda solo las frases (guardar) o el hash visto y los avisos confirmados (aprobar). Esquemas estrictos: un campo de más se rechaza.
- Quién actúa y la hora los pone el servidor. Los roles salen de lo guardado, no del navegador.
- Guardar sobre una revisión vieja y aprobar una pantalla vieja se rechazan (409): se aprueba lo guardado.
- Una consulta aprobada no se edita ni se aprueba de nuevo. Una cadena adulterada se detecta y se frena.
- Aprobar usa la única puerta `aprobarConsulta`; se quitó la `aprobar()` anterior que no miraba los avisos.

## Pendiente de decisión de Santiago
- Qué capacidad puede aprobar (hoy `clinical.author`, la misma que escribir una evolución).
- Guardar huellas de voz: sigue prohibido hasta la decisión legal.
- No se escribe todavía en `clinical_evolutions`: aprobar una consulta no crea una evolución.
- «Huella débil» hoy exige confirmación explícita.

## Migración
`0029_consulta_guardado.sql`: aditiva y repetible. Vuelta atrás en `rollback/0029_revert.sql` (solo si nadie guardó una consulta real).
