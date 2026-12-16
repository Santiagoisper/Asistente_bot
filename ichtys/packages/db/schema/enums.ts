/**
 * Enums compartidos del schema.
 *
 * Viven en su propio módulo (sin importar tablas) para evitar ciclos de
 * inicialización: varias tablas usan estos arrays como `enum` de columnas en
 * tiempo de evaluación del módulo, y unas tablas se referencian entre sí en
 * sus relations. Centralizar los enums acá rompe ese ciclo.
 */

export const studyStatus = ['active', 'closed', 'archived'] as const
export type StudyStatus = (typeof studyStatus)[number]

export const documentType = [
  'protocol',
  'soa',
  'investigator_brochure',
  'lab_manual',
  'pharmacy_manual',
  'other',
] as const
export type DocumentType = (typeof documentType)[number]

export const documentVersionStatus = ['pending', 'processing', 'ready', 'error'] as const
export type DocumentVersionStatus = (typeof documentVersionStatus)[number]

/** Estado de un job de ingestión encolado (bulk import u otros workers). */
export const ingestionJobStatus = ['pending', 'processing', 'ready', 'error'] as const
export type IngestionJobStatus = (typeof ingestionJobStatus)[number]

export const messageRole = ['user', 'assistant'] as const
export type MessageRole = (typeof messageRole)[number]

export const answerConfidence = ['high', 'medium', 'low', 'insufficient_evidence'] as const
export type AnswerConfidence = (typeof answerConfidence)[number]

/**
 * Ciclo de vida del study spec extraído. Nace 'draft' SIEMPRE: la extracción
 * LLM requiere revisión humana antes de usarse operativamente (ALPHI: humano
 * en el loop para objetos críticos).
 */
export const studySpecStatus = ['draft', 'approved', 'superseded'] as const
export type StudySpecStatus = (typeof studySpecStatus)[number]

/** Ciclo de vida del sujeto en el sitio (Fase 1 — screening module). */
export const subjectStatus = [
  'screening',
  'enrolled',
  'screen_failed',
  'withdrawn',
  'completed',
] as const
export type SubjectStatus = (typeof subjectStatus)[number]

/**
 * Qué se le pide al teléfono en un enlace por QR: hablar (`mic`) o leer y
 * marcar conformidad (`consent`). Un enlace tiene un solo propósito desde que
 * nace y no cambia (docs/decisions/telefono-como-microfono-y-consentimiento.md, D26).
 */
export const phoneLinkPurpose = ['mic', 'consent'] as const
export type PhoneLinkPurpose = (typeof phoneLinkPurpose)[number]

/** Ciclo de un enlace de teléfono; ver el detalle en packages/db/schema/phone-links.ts. */
export const phoneLinkStatus = ['pending', 'received', 'consumed', 'expired', 'revoked'] as const
export type PhoneLinkStatus = (typeof phoneLinkStatus)[number]

export const auditAction = [
  'document.upload',
  'document.download',
  'document.delete',
  'embeddings.started',
  'embeddings.completed',
  'embeddings.failed',
  'ingestion.start',
  'ingestion.complete',
  'ingestion.error',
  'ingestion.started',
  'ingestion.completed',
  'ingestion.failed',
  'chat.question',
  'chat.answer',
  'chat.insufficient_evidence',
  'rag.answer.requested',
  'rag.answer.completed',
  'rag.answer.failed',
  'citation.view',
  'document.view',
  'auth.login',
  'auth.access_denied',
  'admin.action',
  'study_spec.approved',
  'study_spec.draft.update',
  'study.create',
  'subject.create',
  'subject.view',
  'evolution.create',
  'evolution.view',
  'evolution.audio.store',
  'evolution.audio.listen',
  'evolution.audio.purge',
  // Cada corrida de la tarea diaria de borrado, borre algo o no: sin este registro, una tarea
  // que deja de correr no se nota. Texto libre en la base: sin migración.
  'retention.run',
  // D24: evolución registrada en el sujeto equivocado. Texto libre en la base: sin migración.
  'evolution.void',
  'evolution.audio.withdraw',
  // Los tramos de lo dictado (docs/decisions/enlace-frase-audio.md). Texto libre en la base: sin migración.
  'evolution.audio.segments.store',
  'evolution.audio.segments.read',
  // Consulta asistida (docs/decisions/consulta-guardado.md). Texto libre en la base: sin migración.
  'consulta.create',
  'consulta.revision.save',
  'consulta.approve',
  'consulta.evolution.create',
  'consulta.view',
  'profile.view',
  'profile.update',
  'profile.proposal.create',
  'profile.proposal.reject',
  'screening.view',
  'lab.extract',
  'agenda.create',
  'agenda.update',
  'agenda.reassign',
  'lab.confirm',
  'lab.reject',
  'lab.evidence.purge',
  'lab.export',
  'org.integration.update',
  'org.os_settings.update',
  'org.access_mode.update',
  'org.access_mode.deadline_set',
  'access.function.grant',
  'access.function.revoke',
  'access.membership.grant',
  'access.membership.update',
  'access.membership.revoke',
  // El enlace del teléfono (docs/decisions/telefono-como-microfono-y-consentimiento.md, D26):
  // crear, abrirlo el teléfono, recibir su carga, retirarla la computadora, revocarlo y vencer.
  // Texto libre en la base: sin migración. Sin contenido clínico en el registro (R3).
  'phone_link.create',
  'phone_link.redeem',
  'phone_link.upload',
  'phone_link.consume',
  'phone_link.revoke',
  'phone_link.expire',
  // La constancia de lectura y conformidad (diseño v2 aprobado:
  // briefs/TELEFONO-QR-CONSTANCIA-DISENO-v2-20261212.md): emitir su QR, recibirla
  // del teléfono (queda guardada, migración 0033) y verla en la cabina.
  // Igual que arriba: texto en la base con este listado TS, sin migración; sin
  // contenido clínico en el registro (R3) y con el término que manda R7.
  'consent.qr_issued',
  'consent.recorded',
  'consent.viewed',
  // Registro de visitas del paciente (migración 0034): registrar una visita realizada y anularla. Texto en la
  // base con este listado TS, sin migración; el registro lleva qué visita y qué día, nunca el motivo (texto libre).
  'subject_visit.recorded',
  'subject_visit.voided',
  // Paquete de visita nivel A (ADR paquete-de-visita-salida-hce.md): copiarlo al portapapeles
  // para pegarlo en la HCE del centro. Texto en la base con este listado TS, sin migración; el
  // registro lleva ids, veredictos y versión — jamás contenido clínico ni el texto copiado (R3).
  'visit_package.copy',
  // Delegaciones del equipo del estudio (migración 0035): otorgar y dar de baja. Texto en la base con este listado
  // TS, sin migración; el registro lleva a quién, el rol, las tareas y las fechas, nunca texto libre (R3).
  'study_delegation.granted',
  'study_delegation.revoked',
  // Datos del sujeto (migración 0037): cargar o corregir sexo y nacimiento. Texto en la base con este listado TS, sin
  // migración; el registro lleva qué campos cambiaron, quién y cuándo, nunca el valor (R3, R5).
  'subject_attributes.recorded',
  // Evidencia de presencialidad (D26): registrar una toma de ubicación. Texto en la base con este
  // listado TS, sin migración; el registro lleva ids, momento y —como etiqueta cerrada— si hubo
  // posición o qué motivo llegó, NUNCA coordenadas ni PII (R3, R5).
  'location_evidence.recorded',
] as const
export type AuditAction = (typeof auditAction)[number]

/**
 * Funciones de una persona en el centro (docs/decisions/study-membership.md).
 * Son acumulables: una persona puede tener varias y sus capacidades son la
 * suma. La capacidad sale de la función; el alcance, de la membresía por
 * estudio. No hay jerarquía entre ellas.
 */
export const memberFunction = [
  'investigator',
  'study_coordinator',
  'lab_assistant',
  'regulatory_assistant',
  'crf_assistant',
  'operations_director',
  'research_director',
  'monitor',
  'platform_admin',
] as const
export type MemberFunction = (typeof memberFunction)[number]

/** Modo de acceso por estudio de una organización. */
export const accessMode = ['open', 'enforced'] as const
export type AccessMode = (typeof accessMode)[number]

/**
 * Tipo de operación que consume tokens (usage_events.kind). Sirve para mostrarle al cliente
 * en qué se gasta su cupo. Nunca se guarda el contenido (preguntas, documentos): solo conteos.
 */
export const usageKind = [
  'chat_answer',
  'chat_eval',
  'chat_title',
  'spec_extraction',
  'clinical_extraction',
  'embedding_document',
  'embedding_query',
] as const
export type UsageKind = (typeof usageKind)[number]

/**
 * Quién paga el consumo: 'platform' = clave propia de la plataforma (cuenta contra el cupo del
 * plan); 'org' = clave que la organización cargó en Ajustes (no consume el cupo).
 */
export const usageKeySource = ['platform', 'org'] as const
export type UsageKeySource = (typeof usageKeySource)[number]

/** Estado de un informe de laboratorio subido (Carga de laboratorios). */
export const labReportStatus = ['pending_review', 'confirmed', 'rejected'] as const
export type LabReportStatus = (typeof labReportStatus)[number]

/** Cómo se leyó el informe: texto de un PDF digital o imagen recortada. */
export const labReportSourceKind = ['pdf_text', 'image'] as const
export type LabReportSourceKind = (typeof labReportSourceKind)[number]

/** Turnos de la Agenda del sitio. */
export const agendaItemKind = ['visit', 'lab', 'call', 'monitoring', 'other'] as const
export type AgendaItemKind = (typeof agendaItemKind)[number]

export const agendaItemStatus = ['scheduled', 'done', 'cancelled', 'no_show'] as const
export type AgendaItemStatus = (typeof agendaItemStatus)[number]

/** Por qué un turno se asigna a alguien sin delegación vigente para visitas (0036). Lista cerrada: sin texto libre. */
export const agendaOverrideReason = ['sin_delegacion_cargada', 'urgencia', 'cobertura_temporal'] as const
export type AgendaOverrideReason = (typeof agendaOverrideReason)[number]

/** Módulo del OS (Queries, Viáticos, Operación) o conector a un sistema de destino. */
export const integrationCategory = ['module', 'connector'] as const
export type IntegrationCategory = (typeof integrationCategory)[number]
