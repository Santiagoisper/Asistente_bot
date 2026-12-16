import { getTableColumns } from 'drizzle-orm'

/**
 * Base de datos de mentira para las pruebas del enlace de teléfono
 * (docs/decisions/telefono-como-microfono-y-consentimiento.md, D26).
 *
 * Copiada del patrón del fixture de «Equipo y accesos»
 * (lib/access/__tests__/access-db-fixture.ts): el objetivo no es burlar las
 * consultas una por una sino dejar correr el código real — rutas, servicio y
 * store — sobre filas de prueba. Para eso, los operadores de drizzle que usan
 * los módulos bajo prueba se reemplazan por otros con la misma firma cuya
 * estructura se puede EVALUAR: el `where()` del fake aplica las condiciones de
 * verdad contra las filas. Las tablas y columnas sí son las reales del schema,
 * así que columna y condición siempre coinciden.
 *
 * La transacción es de mentira pero conserva la propiedad que importa (R3):
 * si el callback lanza, el estado de antes se restaura, como haría el rollback.
 */

type Row = Record<string, unknown>

export type Cond =
  | { kind: 'eq'; column: unknown; value: unknown }
  | { kind: 'and'; conds: Cond[] }
  | { kind: 'or'; conds: Cond[] }

export const eq = (column: unknown, value: unknown): Cond => ({ kind: 'eq', column, value })
export const and = (...conds: Cond[]): Cond => ({ kind: 'and', conds })
export const or = (...conds: Cond[]): Cond => ({ kind: 'or', conds })

/** Orden descendente por una columna, evaluable igual que las condiciones. */
export type Order = { kind: 'desc'; column: unknown }
export const desc = (column: unknown): Order => ({ kind: 'desc', column })

/** Un registro de auditoría que llegó por la transacción. */
export interface AuditCall {
  action: string
  values: Row
}

/** Estado visible por los tests. `resetPhoneLinksFixture()` lo vuelve al default. */
export const fx = {
  phoneLinkRows: [] as Row[],
  payloadRows: [] as Row[],
  /** Copias durables de las constancias (subject_consents). */
  consentRows: [] as Row[],
  /** Evidencias de presencialidad (location_evidence, D26). */
  locationEvidenceRows: [] as Row[],
  /** Registros de auditoría escritos por la transacción del fixture. */
  audits: [] as AuditCall[],
  transactions: 0,
  /** Simula que la tabla de auditoría no se puede escribir: la transacción revierte. */
  failAudit: false,
}

export function resetPhoneLinksFixture(): void {
  fx.phoneLinkRows = []
  fx.payloadRows = []
  fx.consentRows = []
  fx.locationEvidenceRows = []
  fx.audits = []
  fx.transactions = 0
  fx.failAudit = false
}

/**
 * Construye el módulo '@ichtys/db' de mentira sobre el real
 * (`importOriginal`), con las dos tablas del enlace y la de auditoría.
 */
export function makePhoneLinksDbMock(actual: Record<string, unknown>): Record<string, unknown> {
  const phoneLinks = actual['phoneLinks']
  const phoneLinkPayloads = actual['phoneLinkPayloads']
  const subjectConsents = actual['subjectConsents']
  const locationEvidence = actual['locationEvidence']
  const auditLogs = actual['auditLogs']
  if (!phoneLinks || !phoneLinkPayloads || !subjectConsents || !locationEvidence || !auditLogs) {
    throw new Error('fixture: faltan las tablas del schema')
  }

  /** Columna real → nombre de propiedad TS en la fila de prueba, por tabla. */
  const columnsOf = (table: unknown): Map<unknown, string> => {
    const keys = new Map<unknown, string>()
    for (const [tsKey, column] of Object.entries(getTableColumns(table as Parameters<typeof getTableColumns>[0]))) {
      keys.set(column, tsKey)
    }
    return keys
  }
  const tableColumns = new Map<unknown, Map<unknown, string>>([
    [phoneLinks, columnsOf(phoneLinks)],
    [phoneLinkPayloads, columnsOf(phoneLinkPayloads)],
    [subjectConsents, columnsOf(subjectConsents)],
    [locationEvidence, columnsOf(locationEvidence)],
    [auditLogs, columnsOf(auditLogs)],
  ])

  /** A qué tabla pertenece una columna de una condición y con qué nombre de fila. */
  const keyOf = (column: unknown): { rows: Row[]; key: string } => {
    for (const [table, columns] of tableColumns) {
      const key = columns.get(column)
      if (key !== undefined) return { rows: storeOf(table), key }
    }
    throw new Error('fixture: columna desconocida en la condición')
  }

  /** Tabla → array del fixture donde viven sus filas. */
  const storeOf = (table: unknown): Row[] => {
    if (table === phoneLinks) return fx.phoneLinkRows
    if (table === phoneLinkPayloads) return fx.payloadRows
    if (table === subjectConsents) return fx.consentRows
    if (table === locationEvidence) return fx.locationEvidenceRows
    if (table === auditLogs) return []
    throw new Error('fixture: consulta sobre una tabla no preparada')
  }

  const matches = (cond: Cond | undefined, row: Row): boolean => {
    if (!cond) return true
    switch (cond.kind) {
      case 'eq':
        return row[keyOf(cond.column).key] === cond.value
      case 'and':
        return cond.conds.every((child) => matches(child, row))
      case 'or':
        return cond.conds.some((child) => matches(child, row))
    }
  }

  const snapshot = (): { l: Row[]; p: Row[]; c: Row[]; e: Row[]; a: AuditCall[] } => ({
    l: structuredClone(fx.phoneLinkRows),
    p: structuredClone(fx.payloadRows),
    c: structuredClone(fx.consentRows),
    e: structuredClone(fx.locationEvidenceRows),
    a: structuredClone(fx.audits),
  })
  const restore = (snap: { l: Row[]; p: Row[]; c: Row[]; e: Row[]; a: AuditCall[] }): void => {
    fx.phoneLinkRows = snap.l
    fx.payloadRows = snap.p
    fx.consentRows = snap.c
    fx.locationEvidenceRows = snap.e
    fx.audits = snap.a
  }

  const makeQuery = (table: unknown) => {
    const run = (cond: Cond | undefined) => Promise.resolve(storeOf(table).filter((row) => matches(cond, row)))
    /** Esperable: `await` lo resuelve con las filas; `.for('update')` devuelve otro igual. */
    const awaitable = (promise: Promise<Row[]>) => {
      const then = (resolve: (rows: Row[]) => unknown, reject: (err: unknown) => unknown) => promise.then(resolve, reject)
      return { then, for: () => ({ then }) }
    }
    /** Ordena descendente por la columna del `desc()` (fechas ISO o Date comparan igual de bien). */
    const sortByDesc = (rows: Row[], order: Order): Row[] => {
      const { key } = keyOf(order.column)
      const prim = (v: unknown): string | number => (v instanceof Date ? v.getTime() : typeof v === 'number' || typeof v === 'string' ? v : String(v))
      return [...rows].sort((a, b) => {
        const av = prim(a[key])
        const bv = prim(b[key])
        return av === bv ? 0 : av > bv ? -1 : 1
      })
    }
    return {
      where: (cond: Cond) => ({
        ...awaitable(run(cond)),
        orderBy: (order: Order) => awaitable(run(cond).then((rows) => sortByDesc(rows, order))),
      }),
    }
  }

  const fakeDb = {
    select: () => ({ from: (table: unknown) => makeQuery(table) }),
    insert: (table: unknown) => ({
      values: (values: Row) => {
        if (table === auditLogs) {
          if (fx.failAudit) return Promise.reject(new Error('audit insert failed'))
          fx.audits.push({ action: String(values['action']), values })
          return Promise.resolve()
        }
        const row: Row = { ...values, id: values['id'] ?? crypto.randomUUID() }
        storeOf(table).push(row)
        const done = Promise.resolve([row])
        return Object.assign(done, { returning: () => done })
      },
    }),
    update: (table: unknown) => ({
      set: (values: Row) => ({
        where: (cond: Cond) => {
          for (const row of storeOf(table)) {
            if (matches(cond, row)) Object.assign(row, values)
          }
          return Promise.resolve()
        },
      }),
    }),
    delete: (table: unknown) => ({
      where: (cond: Cond) => {
        const rows = storeOf(table)
        for (let i = rows.length - 1; i >= 0; i--) {
          if (matches(cond, rows[i]!)) rows.splice(i, 1)
        }
        return Promise.resolve()
      },
    }),
    transaction: async <T,>(work: (tx: unknown) => Promise<T>): Promise<T> => {
      const snap = snapshot()
      fx.transactions += 1
      try {
        return await work(fakeDb)
      } catch (err) {
        restore(snap)
        throw err
      }
    },
  }

  return {
    ...actual,
    db: fakeDb,
    // Los operadores evaluables reemplazan a los de drizzle: el `where` del fake los aplica.
    eq,
    and,
    or,
    desc,
  }
}
