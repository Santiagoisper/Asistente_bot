/**
 * La tabla `subject_visits` (migración 0034) se aplica en la base aparte del despliegue del código.
 * Mientras no esté, las rutas responden 503 «visits_not_ready» en vez de romper con un 500, y la
 * tarjeta de la ficha se oculta. Postgres avisa «relación inexistente» con el código 42P01, a veces
 * dentro de `cause` (el cliente de consultas envuelve el error original).
 */
export function isVisitsTableMissing(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && typeof e === 'object' && depth < 4; e = (e as { cause?: unknown }).cause, depth++) {
    if ((e as { code?: unknown }).code === '42P01') return true
  }
  return false
}
