import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import * as schema from '@ichtys/db/schema'

/**
 * Datos de salud cifrados campo por campo (regla R5 del marco normativo).
 *
 * Tripwire sobre el esquema. En toda tabla que guarda contenido de un sujeto, cada columna que no sea un
 * identificador, una fecha con hora o un sí/no tiene que ser una columna cifrada (su nombre termina en
 * `_encrypted`) o figurar en la lista de abajo con el motivo por el que va en claro. La regla va al
 * revés a propósito: un tipo de columna nuevo (un número, una fecha, un texto de otro tipo) cae del
 * lado que obliga a decidir. Una columna nueva en una de esas tablas rompe la prueba.
 *
 * Qué tablas mira: las que tienen `subject_id`, la de sujetos, y las que guardan contenido salido de un
 * sujeto sin llevar esa columna (`EXTRA_TABLES`). Una tabla nueva de este último tipo hay que sumarla a mano.
 *
 * Límites:
 * - Mira el nombre de la columna, no lo que se escribe en ella: que una columna `_encrypted` reciba
 *   texto cifrado lo prueban las pruebas de cada servicio, no esta.
 * - No mira `chunks`: texto de documentos del estudio, no de la persona. El contenido de los mensajes
 *   del asistente SÍ se mira desde el PR-B del chat cifrado (2026-11-16): va cifrado y lo heredado
 *   en claro figura como pendiente hasta el sellado.
 * - No mira `audit_logs.metadata`, que es una estructura libre. Hoy guarda motivos de lista cerrada,
 *   nombres de archivo y cantidades; nada impide que un servicio nuevo escriba ahí el texto de una nota.
 *   Que el registro no lleve contenido clínico lo prueban las pruebas de cada ruta, no esta.
 * - Las fechas con hora quedan exentas. Hoy son todas operativas (inicio de un turno, vencimiento,
 *   cuándo se declaró o se revisó algo). Una fecha con hora clínica nueva, como la de una toma de
 *   muestra, pasaría sin anotarse.
 * - Importa solo el esquema, sin cliente: no necesita una base.
 */
const EXTRA_TABLES = ['subjects', 'lab_report_images', 'unassigned_dictation_audios', 'conversations', 'messages', 'phone_link_payloads']

/** Columnas en claro, con su motivo. `tabla.columna` → por qué. */
const PLAIN: Record<string, string> = {
  'location_evidence.moment': 'momento de la toma, de lista cerrada (constancia del paciente o inicio de la grabación del médico); la posición va cifrada en las columnas *_encrypted',
  'location_evidence.missing_reason': 'por qué no hay posición, de lista cerrada (permiso denegado, sin señal, no soportado); la ausencia con motivo jamás se lee como «no presencial»',
  'phone_links.purpose': 'propósito del enlace, de una lista cerrada (hablar o constancia; D26)',
  'phone_links.token_hash': 'hash sha256 del token del QR; no permite abrir el enlace ni reconstruir el token',
  'phone_links.status': 'estado del enlace, de una lista cerrada',
  'phone_links.consent_text_sha256': 'huella sha256 del texto de la constancia que se mostró; no permite reconstruirlo',
  'phone_links.consent_version': 'rótulo de la versión del texto de la constancia mostrado, no dato del sujeto',
  'phone_links.created_by': 'identificador de quien creó el enlace, no dato del sujeto',
  'phone_link_payloads.kind': 'qué lleva el sobre, de una lista cerrada',
  'phone_link_payloads.mime': 'tipo de archivo',
  'phone_link_payloads.size_bytes': 'tamaño del contenido',
  'subjects.subject_code': 'código del estudio, con formato restringido al alta (lib/subjects/subject-code.ts): ni solo números ni solo letras. No frena iniciales seguidas de un número; los sujetos anteriores a la regla conservan su código',
  'subjects.status': 'estado del sujeto, de una lista cerrada',
  'clinical_evolutions.dictation_takes': 'cantidad de tomas dictadas',
  'screening_assessments.study_spec_version': 'número de versión del protocolo extraído',
  'lab_reports.row_count': 'cantidad de renglones del informe',
  'lab_report_images.page': 'número de página',
  'dictation_audios.take': 'número de toma',
  'dictation_audios.size_bytes': 'tamaño del archivo',
  'dictation_audios.duration_sec': 'duración de la grabación',
  'unassigned_dictation_audios.take': 'número de toma',
  'unassigned_dictation_audios.size_bytes': 'tamaño del archivo',
  'unassigned_dictation_audios.duration_sec': 'duración de la grabación',
  'agenda_items.duration_minutes': 'duración del turno',
  'clinical_evolutions.author_user_id': 'identificador de quien escribió, no dato del sujeto',
  'clinical_evolutions.visit_label': 'rótulo de una lista: las visitas del protocolo o una lista corta; el servidor lo comprueba al guardar (lib/subjects/visit-labels.ts). Las evoluciones anteriores a la regla conservan lo que se escribió',
  'screening_assessments.assessments': 'estructura que guarda un sobre cifrado; lo prueban screening-crypto y screening-seal',
  'screening_assessments.summary': 'estructura que guarda un sobre cifrado; lo prueban screening-crypto y screening-seal',
  'lab_reports.status': 'estado del informe, de una lista cerrada',
  'lab_reports.source_kind': 'camino por el que entró, de una lista cerrada',
  'lab_reports.created_by': 'identificador de quien lo cargó',
  'lab_reports.reviewed_by': 'identificador de quien lo revisó',
  'lab_report_images.mime': 'tipo de archivo',
  'lab_report_images.sha256': 'huella del recorte recibido; no permite reconstruirlo (0027)',
  'lab_reports.source_sha256': 'huella del archivo recibido; no permite reconstruirlo (0027)',
  'dictation_audios.mime': 'tipo de archivo',
  'dictation_audios.sha256': 'huella del archivo; no permite reconstruir el contenido',
  'dictation_audios.created_by': 'identificador de quien grabó',
  'unassigned_dictation_audios.mime': 'tipo de archivo',
  'unassigned_dictation_audios.sha256': 'huella del archivo; no permite reconstruir el contenido',
  'unassigned_dictation_audios.created_by': 'identificador de quien grabó',
  'unassigned_dictation_audios.declared_by': 'identificador de quien declaró el error',
  'evolution_voids.reason': 'motivo de la anulación, de una lista cerrada; la nota libre va cifrada aparte',
  'evolution_voids.declared_by': 'identificador de quien declaró el error',
  'consulta_revisiones.numero': 'número de la revisión dentro de la consulta',
  'consulta_revisiones.hash': 'huella sha256 de la revisión; no permite reconstruir el contenido',
  'consulta_revisiones.hash_previo': 'huella sha256 de la revisión anterior; no permite reconstruir el contenido',
  'consulta_revisiones.created_by': 'identificador de quien guardó la revisión',
  'consultas.created_by': 'identificador de quien creó la consulta',
  'consulta_aprobaciones.revision_hash': 'huella sha256 de la revisión aprobada; no permite reconstruir el contenido',
  'consulta_aprobaciones.avisos_confirmados': 'códigos de aviso confirmados, de una lista cerrada',
  'consulta_aprobaciones.approved_by': 'identificador de quien aprobó',
  'consulta_aprobaciones.meaning': 'significado de la firma, de una lista cerrada que fija el servidor',
  'consulta_evoluciones.revision_hash': 'huella sha256 de la revisión aprobada; no permite reconstruir el contenido',
  'consulta_evoluciones.created_by': 'identificador de quien creó la evolución',
  'agenda_items.title': 'TEXTO LIBRE EN CLARO, heredado: el nombre del turno va cifrado en title_encrypted desde el 15/11/2026 y el código ya no escribe acá. Quedan en claro los turnos anteriores hasta que se rellenen; después la columna se saca con otra migración',
  'conversations.user_id': 'identificador de Clerk de quien conversa: texto técnico, no dato del sujeto',
  'messages.role': 'rol del mensaje, de una lista cerrada (user | assistant)',
  'messages.confidence': 'confianza de la respuesta, de una lista cerrada',
  'messages.provider': 'proveedor del modelo que respondió: nombre, no dato de la persona',
  'messages.model': 'identificador del modelo que respondió: nombre, no dato de la persona',
  'agenda_items.kind': 'tipo de turno, de una lista cerrada',
  'agenda_items.status': 'estado del turno, de una lista cerrada',
  'agenda_items.created_by': 'identificador de quien lo agendó',
  'agenda_items.updated_by': 'identificador de quien lo cambió',
  'agenda_items.assigned_user_id': 'identificador de Clerk del médico que atiende el turno, no dato del sujeto (0036)',
  'agenda_items.assigned_override_reason': 'motivo de asignar sin delegación vigente, de una lista cerrada (0036)',
  'subject_consents.consent_text_version': 'rótulo de la versión del texto leído, no dato del sujeto (diseño v2)',
  'subject_consents.consent_text_sha256': 'huella sha256 del texto guardado; no permite reconstruirlo (0033)',
  'subject_consents.payload_sha256': 'huella sha256 del paquete cifrado del sobre de transporte; no permite reconstruirlo (0033)',
  'subject_visits.kind': 'tipo de registro, de una lista cerrada (realizada / anulada) (0034)',
  'subject_visits.visit_name': 'nombre de la visita del cronograma del protocolo («V2»); no es dato del sujeto (0034)',
  'subject_visits.visit_order': 'posición de la visita en el cronograma, solo para mostrar (0034)',
  'subject_visits.occurred_on': 'día en que se hizo la visita; el mismo dato que ya lleva el turno de la agenda (0034)',
  'subject_visits.recorded_by': 'identificador de quien lo registró (0034)',
  'subject_attributes.recorded_by': 'identificador de quien cargó el dato, no dato del sujeto (0037)',
}

/** Lo único que no hace falta anotar: identificadores, fechas con hora y sí/no. */
const STRUCTURAL = /^(uuid|timestamp|boolean)/i

function tables() {
  return Object.values(schema).flatMap((value) => {
    try {
      const config = getTableConfig(value as PgTable)
      return config.columns.length > 0 ? [config] : []
    } catch {
      return []
    }
  })
}

const watched = tables().filter((table) => table.columns.some((column) => column.name === 'subject_id') || EXTRA_TABLES.includes(table.name))
const plainColumns = watched.flatMap((table) =>
  table.columns.filter((column) => !STRUCTURAL.test(column.getSQLType()) && !column.name.endsWith('_encrypted')).map((column) => `${table.name}.${column.name}`),
)

describe('leakage — datos de salud cifrados campo por campo (R5)', () => {
  it('mira las tablas con contenido de un sujeto', () => {
    expect(watched.map((table) => table.name).sort()).toEqual(
      ['agenda_items', 'clinical_evolutions', 'consulta_aprobaciones', 'consulta_evoluciones', 'consulta_revisiones', 'consultas', 'conversations', 'dictation_audios', 'evolution_voids', 'lab_report_images', 'lab_reports', 'location_evidence', 'messages', 'patient_profiles', 'phone_link_payloads', 'phone_links', 'screening_assessments', 'subject_attributes', 'subject_consents', 'subject_visits', 'subjects', 'unassigned_dictation_audios'].sort(),
    )
  })

  it('cada columna en claro está anotada con su motivo; las demás son cifradas', () => {
    expect(plainColumns.sort()).toEqual(Object.keys(PLAIN).sort())
  })

  it('cada tabla mirada tiene al menos una columna cifrada', () => {
    // phone_links no lleva contenido (solo el rastro del evento: propósitos, huellas y
    // estados de listas cerradas); el contenido del enlace vive cifrado en su sobre.
    const without = watched.filter((table) => !['screening_assessments', 'subjects', 'consulta_aprobaciones', 'consulta_evoluciones', 'phone_links'].includes(table.name) && !table.columns.some((column) => column.name.endsWith('_encrypted'))).map((table) => table.name)
    expect(without).toEqual([])
  })

  it('cada motivo dice algo', () => {
    for (const [column, why] of Object.entries(PLAIN)) expect(why.length, column).toBeGreaterThan(10)
  })

  it('el texto libre en claro es exactamente el que está marcado como decisión pendiente', () => {
    const pending = Object.entries(PLAIN).filter(([, why]) => why.startsWith('TEXTO LIBRE EN CLARO')).map(([column]) => column)
    expect(pending.sort()).toEqual(['agenda_items.title'])
  })
})
