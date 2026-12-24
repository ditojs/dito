import { ilike, like, notIlike, notLike, sql } from 'drizzle-orm'
import { getTableConfig, type PgColumn } from 'drizzle-orm/pg-core'
import type { Dialect } from './index.ts'
import { returningDialect } from './returning.ts'

export const postgresDialect: Dialect = {
  ...returningDialect,

  getTableConfig,

  isDateColumn(column) {
    return column.columnType === 'PgDate'
  },

  isArrayColumn(column: PgColumn) {
    return column.dimensions > 0
  },

  // Not checked, since apps may rely on what their columns store:
  getTimestampAdvice() {
    return null
  },

  setupDatabase() {},

  getCurrentDatabase(database) {
    return database
  },

  write(database, callback) {
    return callback(database)
  },

  convertValue(column, value) {
    return value
  },

  convertOperand(column, value) {
    return value
  },

  // Compare with a list in a single parameter, since Postgres takes at most
  // 65535 of them in a query, and `inArray()` needs one for each value:
  isAnyOf(column, values) {
    const list = sql.param(values, {
      mapToDriverValue: (values: unknown[]) =>
        values.map(value => column.mapToDriverValue(value))
    })
    return sql`${column} = any(${list})`
  },

  like,
  notLike,
  ilike,
  notIlike,

  castToText(column) {
    return sql`${column}::text`
  },

  decrease(column, amount) {
    return sql`greatest(${column} - ${amount}, 0)`
  },

  offset(query, offset) {
    return query.offset(offset)
  },

  lock(query) {
    return query.for('update')
  },

  async clearTables(transaction, { table }) {
    await transaction.execute(
      sql`TRUNCATE TABLE ${table} RESTART IDENTITY CASCADE`
    )
  },

  // Advance serial and identity sequences past explicitly seeded ids so
  // subsequent auto-generated inserts do not collide:
  async syncSequence(transaction, model) {
    const idColumn = model.getColumn(model.idColumn)
    if (!/^(?:number|bigint) int/.test(idColumn.dataType)) return
    const { name, schema } = getTableConfig(model.table)
    const quote = (ident: string) => `"${ident.replaceAll('"', '""')}"`
    const qualifiedTable = schema
      ? `${quote(schema)}.${quote(name)}`
      : quote(name)
    await transaction.execute(sql`
      SELECT setval(
        pg_get_serial_sequence(${qualifiedTable}, ${idColumn.name}),
        GREATEST(COALESCE((SELECT MAX(${idColumn}) FROM ${model.table}), 1), 1),
        COALESCE((SELECT MAX(${idColumn}) >= 1 FROM ${model.table}), false)
      )
      WHERE pg_get_serial_sequence(${qualifiedTable}, ${
        idColumn.name
      }) IS NOT NULL
    `)
  },

  getDatabaseError(error) {
    // Drizzle wraps the errors of the driver, which hold their code:
    const { code, message } = ((error as any)?.cause ?? error) as {
      code?: string
      message?: string
    }
    if (code && Object.hasOwn(databaseErrors, code)) {
      const [status, type] = databaseErrors[code]
      // Postgres' message, as Objection sends it, names the constraint but not
      // the stored values of the conflict, unlike its `detail`:
      return { status, type, message }
    }
  }
}

// The statuses and types of Objection's database errors, by Postgres' codes:
const databaseErrors: Record<string, [number, string]> = {
  '23505': [409, 'UniqueViolationError'],
  '23503': [409, 'ForeignKeyViolationError'],
  '23502': [400, 'NotNullViolationError'],
  '23514': [400, 'CheckViolationError'],
  '22P02': [400, 'DataError'],
  '22001': [400, 'DataError'],
  '22003': [400, 'DataError'],
  '22007': [400, 'DataError'],
  '22008': [400, 'DataError']
}
