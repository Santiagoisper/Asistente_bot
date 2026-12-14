/**
 * Datos del sujeto para filtrar procedimientos (docs/decisions/datos-paciente-filtro-procedimientos.md).
 * Sin importar la base ni el cifrado: este archivo viaja al navegador y lo usan igual la pantalla y el servidor.
 * Todo es lista cerrada o mes/año: ningún texto libre.
 */

export const SEX_VALUES = ['femenino', 'masculino', 'otro', 'sin_dato'] as const
export type SubjectSex = (typeof SEX_VALUES)[number]

export const SEX_TEXTS: Record<SubjectSex, string> = {
  femenino: 'Femenino',
  masculino: 'Masculino',
  otro: 'Otro',
  sin_dato: 'Sin dato',
}

export const MONTH_TEXTS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'] as const

export const MIN_BIRTH_YEAR = 1900

/** «2026-12-14» → «2026-12»: el mes de un día ya expresado en la zona del centro. */
export const monthOf = (dayKey: string): string => dayKey.slice(0, 7)

/** ¿Es un «AAAA-MM» real, desde 1900 y no posterior a `currentMonth` («AAAA-MM»)? */
export function isAcceptableBirthMonth(value: string, currentMonth: string): boolean {
  const match = /^(\d{4})-(\d{2})$/.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  return year >= MIN_BIRTH_YEAR && month >= 1 && month <= 12 && value <= currentMonth
}

/** «1970-03» → «marzo de 1970». */
export function formatBirthMonth(value: string): string {
  const [year, month] = value.split('-')
  return `${MONTH_TEXTS[Number(month) - 1]} de ${year}`
}

/**
 * Edad en años cumplidos a un día dado, con mes y año de nacimiento. Sin el día exacto no se sabe si ya cumplió
 * en ese mes: se cuenta como cumplida desde el mes de nacimiento (error máximo, un mes). Para umbrales de edad
 * el filtro de la parte B tendrá que tratar ese mes como «a revisar».
 */
export function ageInYearsOn(birth: string, day: string): number {
  const [by, bm] = birth.split('-').map(Number) as [number, number]
  const [dy, dm] = day.split('-').map(Number) as [number, number]
  return dy - by - (dm < bm ? 1 : 0)
}

export const ATTRIBUTE_ERROR_TEXTS = {
  invalid_input: 'Revisá los datos: elegí el sexo o el mes y año de nacimiento (no puede ser futuro).',
  not_allowed: 'Solo carga estos datos quien tiene delegadas las visitas de este estudio (o, si todavía no hay delegaciones, quien administra los accesos).',
  subject_not_found: 'Ese participante ya no existe; recargá la página.',
  no_change: 'Esos datos ya estaban cargados así.',
  arms_not_available: 'Este protocolo todavía no tiene ramas de procedimientos aprobadas: no se puede cargar la rama.',
  arm_not_declared: 'Esa rama no figura entre las ramas de procedimientos aprobadas del protocolo.',
} as const
export type AttributeErrorCode = keyof typeof ATTRIBUTE_ERROR_TEXTS
