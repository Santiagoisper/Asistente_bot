import { z } from 'zod'

/**
 * study-spec.ts — contrato tipado del study spec extraído del protocolo.
 *
 * Diseñado sobre protocolos reales ICH M11 y formatos EU/Boehringer/Sanofi:
 *   - Sección 3:   objetivos y criterios de valoración (endpoints)
 *   - Sección 5.1: criterios de inclusión (numerados; romanos anidados (i)(a))
 *   - Sección 5.2: criterios de exclusión (numerados)
 *   - Sección 1.3: cronograma de actividades / SoA (visitas)
 *
 * Reglas:
 *  - Cada item lleva provenance (sourcePages del documento fuente) y
 *    confidence reportada por el extractor. Sin provenance no hay item.
 *  - El texto se preserva en el idioma original del protocolo.
 *  - Este schema valida TODO insert en study_specs.spec (jsonb).
 */

export const specConfidence = ['high', 'medium', 'low'] as const
export type SpecConfidence = (typeof specConfidence)[number]

// Cotas de entrada externa (vueltas 2 y 3 del delta zod, H7): este schema
// también parsea el PATCH /api/studies/[id]/spec/[specId] — sin .max, un
// arreglo enorme de elementos inválidos acumula un issue por elemento aunque
// zod sea 4.6.7 (Sicario vuelta 3: 120k sourcePages inválidos → 120k issues
// y respuesta de 18 MB). Los protocolos reales (ICH M11) tienen decenas de
// items y citas de pocas páginas: todos los topes de abajo son márgenes
// holgados. Constantes aquí porque un package no puede importar de apps/web
// (los topes de web viven en apps/web/lib/api/limits.ts). El test guardián
// de apps/web recorre este schema completo y falla si algo queda sin cota.
/** Elementos máximos por arreglo del spec (criterios, endpoints, visitas). */
export const MAX_SPEC_ITEMS = 2_000
/** Procedimientos máximos por visita del SoA. */
export const MAX_SPEC_VISIT_PROCEDURES = 200
/** Largo máximo de la condición escrita para un procedimiento ("solo mujeres en edad fértil"). */
export const MAX_SPEC_PROCEDURE_CONDITION_CHARS = 300
/** Advertencias de extracción máximas guardadas junto al spec. */
export const MAX_SPEC_EXTRACTION_WARNINGS = 200
/** Páginas de fuente citadas por item (protocolos de 200-350 páginas). */
export const MAX_SPEC_SOURCE_PAGES = 100
/** Texto largo de criterio / objetivo / endpoint, sin parafrasear. */
export const MAX_SPEC_TEXT_CHARS = 10_000
/** Número de criterio tal como figura en el protocolo ("(iii)(a)"). */
export const MAX_SPEC_NUMBER_CHARS = 64
/** Nombre o etiquiqueta de visita ("Visita 4", "Semana 12"). */
export const MAX_SPEC_VISIT_LABEL_CHARS = 200
/** Identificación del protocolo (código / título completo / fase). */
export const MAX_SPEC_IDENTIFICATION_CHARS = 2_000
/** Procedimiento individual del SoA. */
export const MAX_SPEC_PROCEDURE_CHARS = 500
/** Advertencia individual de extracción. */
export const MAX_SPEC_WARNING_CHARS = 1_000
/** Identificador de la guía SoA fuente (visitsSource). */
export const MAX_SPEC_SOURCE_ID_CHARS = 100
/** Ramas de procedimientos máximas declaradas en un spec (lista cerrada, D-P3). */
export const MAX_SPEC_PROCEDURE_ARMS = 20
/** Edad máxima en años admitida por una regla de procedimiento. */
export const MAX_SPEC_AGE_YEARS = 120

const provenanceFields = {
  /** Páginas del documento fuente que respaldan este item (1-based). */
  sourcePages: z.array(z.number().int().positive()).min(1).max(MAX_SPEC_SOURCE_PAGES),
  /** Confianza del extractor en la fidelidad del item. */
  confidence: z.enum(specConfidence),
}

/** Criterio de elegibilidad numerado tal como aparece en el protocolo. */
export const eligibilityCriterionSchema = z.object({
  /** Número del criterio en el protocolo ("3", "10a", "(ii)", "(iii)(a)"). Preserva el original. */
  number: z.string().min(1).max(MAX_SPEC_NUMBER_CHARS),
  /** Texto completo del criterio, sin parafrasear. */
  text: z.string().min(1).max(MAX_SPEC_TEXT_CHARS),
  ...provenanceFields,
})
export type EligibilityCriterion = z.infer<typeof eligibilityCriterionSchema>

export const endpointType = ['primary', 'secondary', 'exploratory'] as const

/** Par objetivo ↔ criterio de valoración de la sección de objetivos. */
export const studyEndpointSchema = z.object({
  type: z.enum(endpointType),
  /** Objetivo asociado, texto del protocolo. */
  objective: z.string().min(1).max(MAX_SPEC_TEXT_CHARS),
  /** Criterio de valoración (endpoint), texto del protocolo. */
  endpoint: z.string().min(1).max(MAX_SPEC_TEXT_CHARS),
  ...provenanceFields,
})
export type StudyEndpoint = z.infer<typeof studyEndpointSchema>

/**
 * Valores de sexo de la lista cerrada del doc de decisiones
 * (datos-paciente-filtro-procedimientos.md §1): femenino, masculino, otro.
 * «Sin dato» no es un valor: es la ausencia, y una regla que usa sexo con el
 * dato ausente manda a revisar (nunca «no corresponde»).
 */
export const procedureSexValues = ['femenino', 'masculino', 'otro'] as const
export type ProcedureSexValue = (typeof procedureSexValues)[number]

/**
 * Regla estructurada opcional de un procedimiento (parte B2 de Visitas, doc
 * de decisiones §4). La escribe y aprueba una persona con desplegables, junto
 * con la condición escrita; el extractor no la produce y no viaja al modelo
 * (ver `extractedVisitSchema`). Los campos son opcionales y se combinan con
 * Y; dentro de cada lista, O. La edad es en años cumplidos a la fecha de la
 * visita. Una regla vacía se rechaza: sin regla, el procedimiento le
 * corresponde a todos.
 */
export const procedureRuleSchema = z
  .object({
    /** Sexos a los que el procedimiento corresponde (uno o más). Ausente = cualquier sexo. */
    sex: z.array(z.enum(procedureSexValues)).min(1).max(procedureSexValues.length).optional(),
    /** Edad mínima en años cumplidos a la fecha de la visita. */
    minAgeYears: z.number().int().min(0).max(MAX_SPEC_AGE_YEARS).optional(),
    /** Edad máxima en años cumplidos a la fecha de la visita. */
    maxAgeYears: z.number().int().min(0).max(MAX_SPEC_AGE_YEARS).optional(),
    /** Ramas a las que corresponde (una o más, declaradas en spec.arms). Ausente = cualquier rama. */
    arms: z.array(z.string().min(1).max(MAX_SPEC_VISIT_LABEL_CHARS)).min(1).max(MAX_SPEC_PROCEDURE_ARMS).optional(),
  })
  .refine(
    (rule) =>
      rule.sex !== undefined ||
      rule.minAgeYears !== undefined ||
      rule.maxAgeYears !== undefined ||
      rule.arms !== undefined,
    { message: 'La regla necesita al menos un campo: sexo, edad o rama.' },
  )
  .refine(
    (rule) =>
      rule.minAgeYears === undefined ||
      rule.maxAgeYears === undefined ||
      rule.minAgeYears <= rule.maxAgeYears,
    { message: 'La edad mínima no puede superar la máxima.' },
  )
export type ProcedureRule = z.infer<typeof procedureRuleSchema>

/** Visita del cronograma de actividades (SoA). */
export const studyVisitSchema = z.object({
  /** Identificador de la visita como figura en el SoA ("Visita 4", "V6"). */
  name: z.string().min(1).max(MAX_SPEC_VISIT_LABEL_CHARS),
  /** Etiqueta temporal si existe ("Semana 12"). */
  label: z.string().max(MAX_SPEC_VISIT_LABEL_CHARS).nullable(),
  /** Día nominal del estudio si está definido (puede ser negativo en selección). */
  day: z.number().int().nullable(),
  /**
   * Ventana legada, simétrica, en días. Se sigue leyendo solo para specs
   * viejas: el código nuevo pasa por `normalizeVisitWindow`.
   */
  windowDays: z.number().int().nonnegative().nullable(),
  /** Días antes del día nominal. null si el protocolo no la trae. */
  windowBefore: z.number().int().nonnegative().nullable().default(null),
  /** Días después del día nominal. null si el protocolo no la trae. */
  windowAfter: z.number().int().nonnegative().nullable().default(null),
  /** Procedimientos de la visita según el SoA. */
  procedures: z
    .array(z.string().min(1).max(MAX_SPEC_PROCEDURE_CHARS))
    .max(MAX_SPEC_VISIT_PROCEDURES),
  /**
   * Condición de un procedimiento ("solo mujeres en edad fértil", "rama B"). La escribe una persona al editar el
   * borrador y vale cuando se aprueba el protocolo: el extractor no la produce. Opcional: los specs viejos no la
   * traen. No viaja al modelo (ver `extractedVisitSchema`).
   */
  procedureConditions: z
    .array(
      z.object({
        procedure: z.string().min(1).max(MAX_SPEC_PROCEDURE_CHARS),
        condition: z.string().min(1).max(MAX_SPEC_PROCEDURE_CONDITION_CHARS),
      }),
    )
    .max(MAX_SPEC_VISIT_PROCEDURES)
    .optional(),
  /**
   * Regla estructurada opcional por procedimiento (parte B2 de Visitas). La
   * escribe la misma persona que la condición escrita, con desplegables; solo
   * esta regla filtra, con tres estados siempre separados (corresponde / no
   * corresponde / a revisar: un dato que falta nunca es un «no»). La evalúa
   * `evaluateProcedureRule` en apps/web. Opcional: los specs viejos no la
   * traen y sin regla el procedimiento se comporta como hoy. No viaja al
   * modelo (ver `extractedVisitSchema`).
   */
  procedureRules: z
    .array(
      z.object({
        procedure: z.string().min(1).max(MAX_SPEC_PROCEDURE_CHARS),
        rule: procedureRuleSchema,
      }),
    )
    .max(MAX_SPEC_VISIT_PROCEDURES)
    .optional(),
  ...provenanceFields,
})
export type StudyVisit = z.infer<typeof studyVisitSchema>

/**
 * Esquema que viaja al modelo (ADR-7 §2.2). `windowBefore` y `windowAfter`
 * son nullable requeridos, no opcionales: un `.optional()` o un default
 * los saca del `required` del JSON Schema y, con más de 10 opcionales,
 * `@ai-sdk/anthropic` 4.x abandona la salida estructurada nativa.
 * El esquema guardado (`studyVisitSchema`) sí tiene default, para que una
 * spec vieja siga parseando.
 */
export const extractedVisitSchema = studyVisitSchema
  .omit({ procedureConditions: true, procedureRules: true })
  .extend({
    windowBefore: z.number().int().nonnegative().nullable(),
    windowAfter: z.number().int().nonnegative().nullable(),
  })

/** Identificación del protocolo (portada / sinopsis). */
export const studyIdentificationSchema = z.object({
  protocolCode: z.string().max(MAX_SPEC_IDENTIFICATION_CHARS).nullable(),
  title: z.string().max(MAX_SPEC_IDENTIFICATION_CHARS).nullable(),
  phase: z.string().max(MAX_SPEC_IDENTIFICATION_CHARS).nullable(),
  sourcePages: z.array(z.number().int().positive()).max(MAX_SPEC_SOURCE_PAGES),
})
export type StudyIdentification = z.infer<typeof studyIdentificationSchema>

/** Grupos de extracción con resultado propio (ADR-3 §2.4). */
export const SPEC_GROUP_NAMES = [
  'locator',
  'identification',
  'eligibility',
  'endpoints',
  'visits',
] as const
export type SpecGroupName = (typeof SPEC_GROUP_NAMES)[number]

export const specGroupOutcomeSchema = z.object({
  status: z.enum([
    'ok',
    'provider_error',
    'invalid_output',
    'not_located',
    'skipped',
  ]),
  /** Código estable (nunca texto del modelo ni del documento). */
  code: z.string().max(64).optional(),
})
export type SpecGroupOutcome = z.infer<typeof specGroupOutcomeSchema>

export const specGroupOutcomesSchema = z.object({
  locator: specGroupOutcomeSchema.optional(),
  identification: specGroupOutcomeSchema.optional(),
  eligibility: specGroupOutcomeSchema.optional(),
  endpoints: specGroupOutcomeSchema.optional(),
  visits: specGroupOutcomeSchema.optional(),
})
export type SpecGroupOutcomes = z.infer<typeof specGroupOutcomesSchema>

export const studySpecSchema = z.object({
  identification: studyIdentificationSchema,
  inclusionCriteria: z.array(eligibilityCriterionSchema).max(MAX_SPEC_ITEMS),
  exclusionCriteria: z.array(eligibilityCriterionSchema).max(MAX_SPEC_ITEMS),
  endpoints: z.array(studyEndpointSchema).max(MAX_SPEC_ITEMS),
  visits: z.array(studyVisitSchema).max(MAX_SPEC_ITEMS),
  /**
   * Ramas de procedimientos del protocolo (lista cerrada, D-P3): solo las que
   * cambian QUÉ procedimientos se hacen — nunca la asignación de tratamiento
   * de un estudio ciego. Las declara una persona al revisar el cronograma y
   * de aquí salen las opciones de las reglas por procedimiento y, en la parte
   * B1, de la carga de la rama del sujeto. El extractor no las produce. Sin
   * ramas declaradas, ninguna regla puede usar rama.
   */
  arms: z
    .array(z.string().min(1).max(MAX_SPEC_VISIT_LABEL_CHARS))
    .max(MAX_SPEC_PROCEDURE_ARMS)
    .optional(),
  /**
   * Resultado por grupo (ADR-3 §2.4). Un grupo `invalid_output` deja la
   * extracción en `partial` y hay que reconocerlo para aprobar la spec.
   */
  groupOutcomes: specGroupOutcomesSchema.optional(),
  /** Fuente de las visitas incorporadas desde una guía SoA separada. */
  visitsSource: z.object({
    documentVersionId: z.string().min(1).max(MAX_SPEC_SOURCE_ID_CHARS),
    documentType: z.literal('soa'),
  }).optional(),
  /** Indica que la extracción no produjo un spec utilizable y permite ofrecer reintento. */
  extractionFailed: z.boolean().optional(),
  /** Advertencias de la extracción, guardadas junto al spec para conservar trazabilidad. */
  extractionWarnings: z
    .array(z.string().max(MAX_SPEC_WARNING_CHARS))
    .max(MAX_SPEC_EXTRACTION_WARNINGS)
    .optional(),
}).superRefine((spec, ctx) => {
  // Consistencia entre niveles: una regla solo puede usar ramas declaradas
  // en spec.arms. Sin esto, borrar una rama dejaría reglas huérfanas que
  // ningún sujeto podría satisfacer (y el desplegable no las ofrecería).
  const declared = new Set(spec.arms ?? [])
  spec.visits.forEach((visit, visitIndex) => {
    for (const [entryIndex, entry] of (visit.procedureRules ?? []).entries()) {
      for (const arm of entry.rule.arms ?? []) {
        if (!declared.has(arm)) {
          ctx.addIssue({
            code: 'custom',
            path: ['visits', visitIndex, 'procedureRules', entryIndex, 'rule', 'arms'],
            message: `La rama «${arm}» no está declarada en las ramas del protocolo.`,
          })
        }
      }
    }
  })
})
export type StudySpec = z.infer<typeof studySpecSchema>

/**
 * Grupos que impiden aprobar sin un reconocimiento explícito: todo resultado
 * distinto de `ok`/`skipped` deja la extracción en `partial` (ADR-3 §2.4).
 */
export function groupsNeedingAcknowledgement(spec: StudySpec): SpecGroupName[] {
  const outcomes = spec.groupOutcomes
  if (!outcomes) return []
  return SPEC_GROUP_NAMES.filter((group) => {
    const outcome = outcomes[group]
    return outcome !== undefined && outcome.status !== 'ok' && outcome.status !== 'skipped'
  })
}

export function emptyStudySpec(): StudySpec {
  return {
    identification: { protocolCode: null, title: null, phase: null, sourcePages: [] },
    inclusionCriteria: [],
    exclusionCriteria: [],
    endpoints: [],
    visits: [],
  }
}

export function mergeSoaVisits(
  previous: StudySpec | null,
  visits: StudySpec['visits'],
  documentVersionId: string,
  visitsOutcome?: SpecGroupOutcome,
): StudySpec {
  const { groupOutcomes: previousOutcomes, ...base } = previous ?? emptyStudySpec()
  // El resultado de `visits` del spec previo describe las visitas del
  // protocolo que este SoA reemplaza por completo: se descarta. Sólo
  // sobrevive el resultado de la extracción SoA (si lo hubo) y los demás
  // grupos quedan intactos (ADR-3 §2.4).
  const outcomes: SpecGroupOutcomes = { ...previousOutcomes }
  delete outcomes.visits
  if (visitsOutcome) outcomes.visits = visitsOutcome

  return {
    ...base,
    visits,
    ...(Object.keys(outcomes).length > 0 ? { groupOutcomes: outcomes } : {}),
    extractionFailed: false,
    extractionWarnings: [],
    visitsSource: { documentVersionId, documentType: 'soa' },
  }
}
