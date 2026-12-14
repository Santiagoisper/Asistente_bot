# Equipo del estudio y delegación (PI / Sub-I) — plan del paso 3 de Visitas

Estado: PROPUESTA del 14/12/2026 bajo el mando de Santiago. Nada de esto está construido. **Revisa M9** de `study-membership.md`
(«la delegación es asunto del CRF y no se modela en Ichtys»): Santiago decidió el 14/12 que Alphi lleve un espejo de las delegaciones.

## Qué ya existe
- `member_functions`: la función de una persona en el centro (investigator, study_coordinator…), igual en todos sus estudios.
- `study_memberships`: a qué estudios entra. `study_label` («PI», «Sub-PI») es informativo y NO autoriza nada.
- No existe: quién delegó qué en quién, desde cuándo, ni el médico asignado a un turno.

## Qué se agrega (tres PR chicos, en este orden)
1. **Tabla `study_delegations`** (migración aditiva, repetible, con snapshot de Neon antes de aplicar). Una fila por delegación:
   estudio, persona (user_id), rol en el estudio (`pi` | `sub_i` | `coordinacion` | otro), tareas delegadas (lista cerrada de códigos),
   vigencia (desde / hasta), `origen` (`alphi` | `espejo_crf`), quién la cargó y cuándo. De SOLO AGREGAR, como `subject_visits`:
   revocar = agregar una fila de baja; no se edita ni se borra. Sin datos de pacientes.
2. **Médico asignado en el turno**: `agenda_items.assigned_user_id` (nullable). Solo se puede asignar a quien tenga una delegación
   vigente para la tarea «visitas» en ese estudio y fecha; si no, la agenda avisa y deja asignar con motivo escrito.
3. **Inicio filtra por médico**: la tarjeta «Mis turnos» muestra los asignados a quien mira; quien no tiene turnos propios ve todos.

## Qué NO hace
- No reemplaza el registro de delegaciones del patrocinador: es un espejo y lo dice en pantalla con el campo `origen`.
- No autoriza ni bloquea acciones clínicas por su cuenta (igual que `study_label`): solo orienta la agenda y deja constancia.
- No se firma nada por el PI: la carga de una delegación la hace una persona con administración de accesos y queda en la auditoría.

## Decisiones que necesito de Santiago (con la propuesta por defecto)
| # | Pregunta | Por defecto |
|---|---|---|
| D1 | ¿Quién puede cargar una delegación? | Quien tenga administración de accesos, no el propio delegado |
| D2 | ¿La tarea «visitas» exige delegación vigente para asignar un turno? | Avisa y deja seguir con motivo escrito; no bloquea |
| D3 | ¿Lista de tareas delegables? | Visitas, consentimiento, evolución clínica, medicación, extracciones, otras (texto) |

Si no hay respuesta, avanzo con los valores por defecto y lo anoto como decisión tomada bajo mando total.
